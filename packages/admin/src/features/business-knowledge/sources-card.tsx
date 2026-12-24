import { Card } from "../../components/card.js";
import { EmptyState } from "../../components/empty-state.js";
import { AddWebsiteDialog } from "./add-website-dialog.js";
import { SourceTable } from "./source-table.js";
import { TextSourceDialog } from "./text-source-dialog.js";
import type { SourceList } from "./use-sources.js";

export function SourcesCard({ sourceList, isPending }: { sourceList: SourceList | undefined; isPending: boolean }) {
  return (
    <Card
      title="Sources"
      action={
        <div className="flex flex-wrap justify-end gap-2">
          <AddWebsiteDialog />
          <TextSourceDialog />
        </div>
      }
    >
      {isPending ? <p className="text-muted-foreground">Loading sources...</p> : null}
      {sourceList && !sourceList.searchByMeaning ? (
        <p className="text-muted-foreground">
          Search is by words only. Set up OpenAI or Ollama to also search by meaning.
        </p>
      ) : null}
      {/* Not after a failure, when nothing is known about the list. */}
      {sourceList?.sources.length === 0 ? (
        <EmptyState
          title="No sources yet"
          detail="Add your website or paste text, and the assistant can answer from it."
        />
      ) : null}
      {sourceList?.sources.length ? <SourceTable sources={sourceList.sources} /> : null}
    </Card>
  );
}
