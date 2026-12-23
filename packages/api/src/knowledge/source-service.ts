import { BadRequestError, NotFoundError } from "../common/error/app-error.js";
import { chunkText, sectionsFromPlainText } from "./chunk-text.js";
import type { ContentSource, ContentSourceInput, PassageDraft, TextSourceInput } from "./knowledge-types.js";
import type { PassageDao } from "./passage-dao.js";
import type { SourceDao } from "./source-dao.js";

const MAX_PASSAGES_PER_SOURCE = 2_000;
const MAX_PASSAGES_IN_TOTAL = 10_000;

export type SourceService = ReturnType<typeof createSourceService>;

export function createSourceService({ sourceDao, passageDao }: { sourceDao: SourceDao; passageDao: PassageDao }) {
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

  return {
    list(): { sources: ContentSource[]; searchByMeaning: boolean } {
      return { sources: sourceDao.list(), searchByMeaning: false };
    },

    add(input: ContentSourceInput): ContentSource {
      if (input.type === "website") throw new BadRequestError("Website sources are not available yet");
      const passages = passagesOfText(input, 0);
      return sourceDao.inTransaction(() => {
        const { id } = sourceDao.create({ type: "text", name: input.name, text: input.text, status: "ready" });
        passageDao.replaceForSource(id, passages);
        return get(id);
      });
    },

    updateText(id: string, input: TextSourceInput): ContentSource {
      const source = get(id);
      if (source.type !== "text") throw new BadRequestError("Only a text source can be edited");
      const passages = passagesOfText(input, source.passageCount);
      return sourceDao.inTransaction(() => {
        passageDao.replaceForSource(id, passages);
        sourceDao.update(id, { name: input.name, text: input.text });
        return get(id);
      });
    },

    delete(id: string): void {
      if (!sourceDao.delete(id)) throw new NotFoundError("Source not found");
    },
  };
}
