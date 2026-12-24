const MAX_TITLE_CHARACTERS = 200;

/**
 * Cuts a title or a heading to 200 characters, between words where possible. Each passage of a page is stored with both,
 * and a website decides how long they are.
 */
export function cutTitle(title: string): string {
  if (title.length <= MAX_TITLE_CHARACTERS) return title;
  // One character is for the ellipsis. The next one shows whether a word ends here.
  const start = title.slice(0, MAX_TITLE_CHARACTERS);
  const space = start.lastIndexOf(" ");
  const kept = space > 0 ? start.slice(0, space) : start.slice(0, -1);
  // Not half of a character that takes two, such as an emoji.
  return `${kept.replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}
