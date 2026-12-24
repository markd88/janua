import { Button } from "../../components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "../../components/ui/dialog.js";
import type { ContentSourceListItem } from "../../lib/api.js";
import { countOf } from "./source-status.js";

/** The "2 warnings" button of a source and the list it opens. */
export function WarningsDialog({ source }: { source: ContentSourceListItem }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`${countOf(source.warnings.length, "warning")} for ${source.name}`}
        >
          {countOf(source.warnings.length, "warning")}
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <div className="flex items-start justify-between gap-4.5">
          <DialogTitle className="wrap-anywhere">Warnings for {source.name}</DialogTitle>
          <DialogClose asChild>
            <Button variant="outline">Close</Button>
          </DialogClose>
        </div>
        <ul className="grid list-disc gap-1.5 pl-5 wrap-anywhere">
          {source.warnings.map((warning, index) => (
            <li key={index}>{warning}</li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
