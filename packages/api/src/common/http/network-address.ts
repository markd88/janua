import { isIPv4, isIPv6 } from "node:net";

/**
 * What to count as one network client: an IPv4 address, or the /64 network of an IPv6 address, because one client
 * usually controls all of it. Accepts a port after the address. Returns anything that is not an address unchanged.
 */
export function networkClient(value: string): string {
  const address = withoutPort(value);
  if (isIPv4(address)) return address;
  if (!isIPv6(address)) return value;

  const groups = ipv6Groups(address);
  // ::ffff:a.b.c.d is how a server that listens on IPv6 sees an IPv4 client.
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return groups
      .slice(6)
      .flatMap((group) => [group >> 8, group & 0xff])
      .join(".");
  }
  const network = groups.slice(0, 4).map((group) => group.toString(16));
  return `${network.join(":")}::/64`;
}

/** Turns `1.2.3.4:80`, `[2001:db8::1]:80` and `[2001:db8::1]` into the address alone. */
function withoutPort(value: string): string {
  return /^\[(.+)\](?::\d+)?$/.exec(value)?.[1] ?? /^([\d.]+):\d+$/.exec(value)?.[1] ?? value;
}

/** The eight 16-bit groups of a valid IPv6 address. */
function ipv6Groups(address: string): number[] {
  const [withoutZone = ""] = address.split("%");
  const [head = "", tail] = withoutZone.split("::");
  const before = parseGroups(head);
  if (tail === undefined) return before;
  const after = parseGroups(tail);
  return [...before, ...Array<number>(8 - before.length - after.length).fill(0), ...after];
}

function parseGroups(text: string): number[] {
  if (!text) return [];
  return text.split(":").flatMap((group) => {
    if (!group.includes(".")) return [parseInt(group, 16)];
    const [a = 0, b = 0, c = 0, d = 0] = group.split(".").map(Number);
    return [a * 256 + b, c * 256 + d];
  });
}
