import { normalizeUrl } from "../clients/crawler/normalize-url.js";
import { BadRequestError, NotFoundError } from "../common/error/app-error.js";
import { cutTitle } from "../common/text/cut-title.js";
import type { JobService } from "../job/job-service.js";
import { chunkText, sectionsFromPlainText } from "./chunk-text.js";
import {
  MAX_PASSAGES_IN_TOTAL,
  MAX_PASSAGES_PER_SOURCE,
  type ContentSource,
  type ContentSourceInput,
  type ContentSourceListItem,
  type PassageDraft,
  type TextSourceInput,
} from "./knowledge-types.js";
import type { PassageDao } from "./passage-dao.js";
import type { RetrievalService } from "./retrieval-service.js";
import type { SourceDao } from "./source-dao.js";
import { createSourceJobService, type Crawler } from "./source-job-service.js";

export type SourceService = ReturnType<typeof createSourceService>;

export function createSourceService({
  sourceDao,
  passageDao,
  retrievalService,
  jobService,
  crawler,
}: {
  sourceDao: SourceDao;
  passageDao: PassageDao;
  retrievalService: RetrievalService;
  jobService: JobService;
  crawler: Crawler;
}) {
  const sourceJobService = createSourceJobService({ sourceDao, passageDao, retrievalService, jobService, crawler });

  /** Cuts a text into passages. Throws BadRequestError if there are none, or more than there is room for. */
  function passagesOfText({ name, text }: TextSourceInput, replacedCount: number): PassageDraft[] {
    const passages = chunkText({ pageTitle: name, sections: sectionsFromPlainText(text) });
    if (passages.length === 0) throw new BadRequestError("text: Add some text besides the headings");
    if (passages.length > MAX_PASSAGES_PER_SOURCE) {
      throw new BadRequestError(
        `text: A source can hold at most ${MAX_PASSAGES_PER_SOURCE.toLocaleString("en-US")} passages`,
      );
    }
    if (passageDao.countAll() - replacedCount + passages.length > MAX_PASSAGES_IN_TOTAL) {
      throw new BadRequestError(
        `text: All sources together can hold at most ${MAX_PASSAGES_IN_TOTAL.toLocaleString("en-US")} passages`,
      );
    }
    return passages;
  }

  function get(id: string): ContentSource {
    const source = sourceDao.get(id);
    if (!source) throw new NotFoundError("Source not found");
    return source;
  }

  /** Waits for the vectors of a source that was just saved. Returns it with the warning that this may have added. */
  async function withVectors(saved: ContentSource): Promise<ContentSource> {
    await retrievalService.waitForSource(saved.id);
    // It can have been deleted in the meantime.
    return sourceDao.get(saved.id) ?? saved;
  }

  /** Returns the source as it is before its turn to be read. Throws BadRequestError if it cannot be added. */
  function addWebsite(address: string): ContentSource {
    const url = normalizeUrl(address);
    if (!url) {
      throw new BadRequestError("url: The address must start with http:// or https://, without a username or password");
    }
    const isAdded = sourceDao.list().some((source) => source.url && isSameWebsite(new URL(source.url), url));
    if (isAdded) throw new BadRequestError("This website is already a source");
    return sourceDao.inTransaction(() => {
      const source = sourceDao.create({ type: "website", name: cutTitle(url.host), url: url.href, status: "waiting" });
      sourceJobService.enqueue(source.id);
      return source;
    });
  }

  return {
    /** Returns the source with its text. Throws NotFoundError if there is none. */
    get,

    list(): { sources: ContentSourceListItem[]; searchByMeaning: boolean } {
      return { sources: sourceDao.list(), searchByMeaning: retrievalService.searchesByMeaning };
    },

    async add(input: ContentSourceInput): Promise<ContentSource> {
      if (input.type === "website") return addWebsite(input.url);
      const passages = passagesOfText(input, 0);
      const saved = sourceDao.inTransaction(() => {
        const { id } = sourceDao.create({ type: "text", name: input.name, text: input.text, status: "ready" });
        passageDao.replaceForSource(id, passages);
        retrievalService.requestSource(id);
        return get(id);
      });
      return withVectors(saved);
    },

    addWebsite,

    async updateText(id: string, input: TextSourceInput): Promise<ContentSource> {
      const source = get(id);
      if (source.type !== "text") throw new BadRequestError("Only a text source can be edited");
      const passages = passagesOfText(input, source.passageCount);
      const saved = sourceDao.inTransaction(() => {
        passageDao.replaceForSource(id, passages);
        sourceDao.update(id, { name: input.name, text: input.text });
        retrievalService.requestSource(id);
        return get(id);
      });
      return withVectors(saved);
    },

    /** Reads a website again. Its passages stay in use until that has succeeded. */
    recrawl(id: string): ContentSource {
      if (get(id).type !== "website") throw new BadRequestError("Only a website can be read again");
      if (sourceJobService.isPending(id)) return get(id);
      return sourceDao.inTransaction(() => {
        sourceJobService.enqueue(id);
        return get(id);
      });
    },

    delete(id: string): void {
      sourceDao.inTransaction(() => {
        if (!sourceDao.delete(id)) throw new NotFoundError("Source not found");
        sourceJobService.cancel(id);
        retrievalService.cancelSource(id);
      });
    },
  };
}

/** Whether both addresses, already normalised, are the same apart from a slash at the end of the path. */
function isSameWebsite(a: URL, b: URL): boolean {
  const withoutSlash = ({ origin, pathname, search }: URL) => `${origin}${pathname.replace(/\/$/, "")}${search}`;
  return withoutSlash(a) === withoutSlash(b);
}
