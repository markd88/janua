/** The most that DNS allows. */
const MAX_HOST_CHARACTERS = 253;

/**
 * Whether the host in an address is too long to exist. Ask this before giving an address from someone else to the URL
 * parser: the time that takes to convert a name with letters outside ASCII grows with the square of its length.
 */
export function hasOverlongHost(url: string): boolean {
  if (url.length <= MAX_HOST_CHARACTERS) return false;
  // The parser ignores these characters, takes \ for /, and accepts any number of slashes after http: and https:.
  const cleaned = url.replace(/[\t\n\r]/g, "").replace(/^[\0-\x20]+/, "");
  const authority = /^(?:https?:[\\/]*|[\\/]{2,})([^\\/?#]*)/i.exec(cleaned)?.[1] ?? "";
  const host = authority.slice(authority.lastIndexOf("@") + 1).replace(/:\d*$/, "");
  return host.length > MAX_HOST_CHARACTERS;
}
