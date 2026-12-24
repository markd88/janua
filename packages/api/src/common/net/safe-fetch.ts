import dns, { type LookupAddress } from "node:dns";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { hasOverlongHost } from "./host-length.js";
import { isPrivateIpAddress } from "./private-address.js";

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
/** How far into a page browsers look for the tag that names its encoding. */
const META_CHARSET_BYTES = 1_024;

/** The address must not be fetched: it is on a private network, or is not a plain web address. */
export class UnsafeAddressError extends Error {
  override name = "UnsafeAddressError";
}

/** The one kind of unsafe address that `allowPrivateNetwork` allows. */
export class PrivateAddressError extends UnsafeAddressError {
  override name = "PrivateAddressError";
}

/** The server answered, but with something that cannot be read. */
export class UnreadableResponseError extends Error {
  override name = "UnreadableResponseError";
}

export interface SafeFetchInit {
  signal: AbortSignal;
  maxBytes: number;
  headers: Record<string, string>;
  /** Waited for before each request, so also before that of a redirect. */
  beforeRequest?: () => Promise<void>;
}

export interface SafeFetchResponse {
  /** The address that answered, after redirects. */
  url: string;
  status: number;
  contentType: string;
  body: string;
}

/**
 * Makes a GET for addresses that come from other people, without letting them reach the network that the server is in.
 * For the first address and for each redirect, it resolves the name, refuses it with an `UnsafeAddressError` if any of
 * its addresses is private, and connects to those same addresses. A second lookup could give a different answer.
 */
export function createSafeFetch(options: { allowPrivateNetwork: boolean; lookup?: typeof dns.lookup }) {
  const { allowPrivateNetwork, lookup = dns.lookup } = options;

  return async (url: string, init: SafeFetchInit): Promise<SafeFetchResponse> => {
    let target = parseTarget(url);
    try {
      for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
        await init.beforeRequest?.();
        const addresses = await resolveHost(target, lookup, init.signal);
        if (!allowPrivateNetwork && addresses.some(({ address }) => isPrivateIpAddress(address))) {
          throw new PrivateAddressError("it is on a private network");
        }

        const response = await request(target, addresses, init);
        const { location } = response.headers;
        if (REDIRECT_STATUSES.has(response.statusCode ?? 0) && location) {
          response.destroy();
          target = parseTarget(location, target);
          continue;
        }

        const contentType = response.headers["content-type"] ?? "";
        const body = decode(await readBody(response, init.maxBytes), contentType);
        return { url: target.href, status: response.statusCode ?? 0, contentType, body };
      }
    } catch (error) {
      // Node wraps the reason in an error of its own.
      init.signal.throwIfAborted();
      throw error;
    }
    throw new UnreadableResponseError(`it redirects more than ${MAX_REDIRECTS} times`);
  };
}

function parseTarget(url: string, base?: URL): URL {
  if (hasOverlongHost(url) || !URL.canParse(url, base))
    throw new UnsafeAddressError("it leads to an address that is not valid");
  const target = new URL(url, base);
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new UnsafeAddressError("its address does not start with http:// or https://");
  }
  if (target.username || target.password) {
    throw new UnsafeAddressError("its address contains a username or password");
  }
  return target;
}

async function resolveHost(target: URL, lookup: typeof dns.lookup, signal: AbortSignal): Promise<LookupAddress[]> {
  // The URL parser has already turned forms such as 2130706433 and 0x7f.1 into 127.0.0.1.
  const hostname = target.hostname.replace(/^\[|\]$/g, "");
  const family = isIP(hostname);
  if (family) return [{ address: hostname, family }];

  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    // A lookup cannot be stopped, only no longer waited for.
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    lookup(hostname, { all: true }, (error, addresses) => {
      signal.removeEventListener("abort", stop);
      if (error) reject(error);
      else if (addresses.length === 0) reject(Object.assign(new Error("No address found"), { code: "ENOTFOUND" }));
      else resolve(addresses);
    });
  });
}

function request(target: URL, addresses: LookupAddress[], init: SafeFetchInit): Promise<IncomingMessage> {
  // Takes the place of the DNS lookup of the connection. The URL keeps its host name, so the Host header and the check
  // of the certificate are about the name, not the address.
  const lookup: LookupFunction = (_hostname, options, callback) => {
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0]!.address, addresses[0]!.family);
  };
  const client = target.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    client
      .get(
        target,
        {
          // The shared agent could reuse a connection that was not checked here, or go through a proxy that resolves the
          // name itself.
          agent: false,
          lookup,
          signal: init.signal,
          headers: { ...init.headers, "Accept-Encoding": "identity" },
        },
        resolve,
      )
      .on("error", reject);
  });
}

async function readBody(response: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const encoding = response.headers["content-encoding"];
  if (encoding && encoding.toLowerCase() !== "identity") {
    response.destroy();
    throw new UnreadableResponseError("it is compressed, although that was not asked for");
  }

  const chunks: Buffer[] = [];
  let size = 0;
  // Leaving the loop with an error closes the connection.
  for await (const chunk of response as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) throw new UnreadableResponseError(`it is larger than ${formatBytes(maxBytes)}`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function formatBytes(bytes: number): string {
  const megabytes = bytes / 1024 ** 2;
  return megabytes >= 1 ? `${Number(megabytes.toFixed(1))} MB` : `${bytes} bytes`;
}

function decode(body: Buffer, contentType: string): string {
  const start = body.subarray(0, META_CHARSET_BYTES).toString("latin1");
  const charset =
    /charset\s*=\s*["']?([\w:.-]+)/i.exec(contentType)?.[1] ??
    /<meta\s[^>]*?charset\s*=\s*["']?\s*([\w:.-]+)/i.exec(start)?.[1] ??
    "utf-8";
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    // A name that TextDecoder does not know.
    return new TextDecoder().decode(body);
  }
}
