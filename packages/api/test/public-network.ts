import http from "node:http";
import https from "node:https";
import { isIP, type AddressInfo, type LookupFunction, type Socket } from "node:net";
import { vi } from "vitest";

/** Addresses of a public range that is reserved for documentation, so nothing real is behind them. */
export const PUBLIC_ADDRESS = "203.0.113.10";
export const OTHER_PUBLIC_ADDRESS = "203.0.113.20";

type DnsAnswer = (error: Error | null, addresses: Array<{ address: string; family: number }>) => void;

/** A `dns.lookup` that answers from `hosts`: the first list at the first question, then the next, then the last again. */
export function fakeLookup(hosts: Record<string, string[][]>) {
  const asked: string[] = [];
  const lookup = (hostname: string, _options: unknown, callback: DnsAnswer) => {
    const answers = hosts[hostname] ?? (isIP(hostname) ? [[hostname]] : []);
    const count = asked.filter((name) => name === hostname).length;
    asked.push(hostname);
    const addresses = answers[Math.min(count, answers.length - 1)];
    if (!addresses) {
      callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: "ENOTFOUND" }), []);
      return;
    }
    callback(
      null,
      addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
    );
  };
  return { lookup: lookup as never, asked };
}

/**
 * Leads every connection of `node:http` and `node:https` to this machine, whatever address it is for, and returns the
 * list of the addresses that the connections were meant for.
 */
export function redirectConnectionsHere(): string[][] {
  const connections: string[][] = [];
  for (const { prototype } of [http.Agent, https.Agent]) {
    const connect = prototype.createConnection as (options: ConnectOptions, ...rest: unknown[]) => Socket;
    vi.spyOn(prototype, "createConnection").mockImplementation(function (this: unknown, ...args: unknown[]) {
      const [options, ...rest] = args as [ConnectOptions, ...unknown[]];
      const lookup: LookupFunction = (hostname, lookupOptions, callback) => {
        options.lookup(hostname, { ...lookupOptions, all: true }, (error, addresses) => {
          if (error) return callback(error, []);
          connections.push((addresses as Array<{ address: string }>).map(({ address }) => address));
          if (lookupOptions.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
          else callback(null, "127.0.0.1", 4);
        });
      };
      return connect.call(this, { ...options, lookup }, ...rest);
    } as never);
  }
  return connections;
}

interface ConnectOptions {
  lookup: LookupFunction;
}

export async function listen(server: http.Server | https.Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}
