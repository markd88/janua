import type { ContentSourceListItem } from "../../lib/api.js";

export function isBeingRead({ status }: ContentSourceListItem): boolean {
  return status === "waiting" || status === "reading";
}

/** `1 page`, `12 pages`. */
export function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** What the status tag of a source says, and its colour. */
export function statusTag(source: ContentSourceListItem): { label: string; className: string } {
  switch (source.status) {
    case "waiting":
      return { label: "Waiting", className: "border-tag-gray-line bg-tag-gray-fill text-tag-gray-text" };
    case "reading":
      return {
        label: `Reading ${source.pagesRead} of ${source.pagesFound}`,
        className: "border-tag-blue-line bg-tag-blue-fill text-tag-blue-text",
      };
    case "ready":
      return {
        label: source.type === "website" ? `Ready · ${countOf(source.pagesRead, "page")}` : "Ready",
        className: "border-tag-green-line bg-tag-green-fill text-tag-green-text",
      };
    case "failed":
      return { label: "Failed", className: "border-tag-red-line bg-tag-red-fill text-tag-red-text" };
  }
}
