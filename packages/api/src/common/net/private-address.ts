import { BlockList, isIP } from "node:net";

/** IPv4 networks that are not on the public internet. */
const PRIVATE_IPV4: Array<[network: string, prefix: number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  // Shared by the customers of a provider, and by some cloud networks and VPNs.
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  // Multicast, reserved and broadcast.
  ["224.0.0.0", 3],
];

const PRIVATE_IPV6: Array<[network: string, prefix: number]> = [
  // Unspecified, loopback and the old form of an IPv4 address in an IPv6 one.
  ["::", 96],
  ["64:ff9b:1::", 48],
  // Teredo, a tunnel to an IPv4 address.
  ["2001::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
];

const privateNetworks = createBlockList();

/**
 * Whether an IP address is private, loopback, link-local or otherwise not on the public internet. Anything that is not
 * an IP address counts as private, so that it is not connected to by mistake.
 */
export function isPrivateIpAddress(address: string): boolean {
  const [withoutZone = ""] = address.split("%");
  const family = isIP(withoutZone);
  return family === 0 || privateNetworks.check(withoutZone, family === 6 ? "ipv6" : "ipv4");
}

function createBlockList(): BlockList {
  const list = new BlockList();
  for (const [network, prefix] of PRIVATE_IPV6) list.addSubnet(network, prefix, "ipv6");
  for (const [network, prefix] of PRIVATE_IPV4) {
    // Also matches the IPv4 address inside ::ffff:0:0/96.
    list.addSubnet(network, prefix, "ipv4");
    // IPv4-translated, NAT64 and 6to4 addresses lead to the IPv4 address inside them.
    list.addSubnet(`::ffff:0:${network}`, 96 + prefix, "ipv6");
    list.addSubnet(`64:ff9b::${network}`, 96 + prefix, "ipv6");
    list.addSubnet(`2002:${toHexGroups(network)}::`, 16 + prefix, "ipv6");
  }
  return list;
}

function toHexGroups(address: string): string {
  const [a = 0, b = 0, c = 0, d = 0] = address.split(".").map(Number);
  return [a * 256 + b, c * 256 + d].map((group) => group.toString(16)).join(":");
}
