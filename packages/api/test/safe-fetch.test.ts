import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http, { type RequestListener } from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isPrivateIpAddress } from "../src/common/net/private-address.js";
import { createSafeFetch, UnreadableResponseError, UnsafeAddressError } from "../src/common/net/safe-fetch.js";
import { fakeLookup, listen, OTHER_PUBLIC_ADDRESS, PUBLIC_ADDRESS, redirectConnectionsHere } from "./public-network.js";

const servers: http.Server[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) {
    server.close();
    server.closeAllConnections();
  }
});

async function serve(listener: RequestListener): Promise<number> {
  const server = http.createServer(listener);
  servers.push(server);
  return listen(server);
}

function init(overrides: { signal?: AbortSignal; maxBytes?: number } = {}) {
  return { signal: new AbortController().signal, maxBytes: 10_000, headers: { "User-Agent": "test" }, ...overrides };
}

describe("isPrivateIpAddress", () => {
  it.each([
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "100.127.255.255",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.8",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::7f00:1",
    "::ffff:10.0.0.1",
    "::ffff:a00:1",
    "64:ff9b::10.0.0.1",
    "64:ff9b:1::1",
    "2002:a00:1::1",
    "::ffff:0:10.0.0.1",
    "2001::1",
    "2001:0:808:808::1",
    "fc00::1",
    "fd00::1",
    "fe80::1",
    "fe80::1%en0",
    "febf::1",
    "fec0::1",
    "ff02::1",
    "not an address",
  ])("counts %s as private", (address) => {
    expect(isPrivateIpAddress(address)).toBe(true);
  });

  it.each([
    "8.8.8.8",
    "100.63.255.255",
    "100.128.0.1",
    "172.15.0.1",
    "172.32.0.1",
    "192.169.0.1",
    "::ffff:8.8.8.8",
    "64:ff9b::8.8.8.8",
    "2002:808:808::1",
    "::ffff:0:8.8.8.8",
    "2001:1::1",
    "2606:4700::1111",
  ])("counts %s as public", (address) => {
    expect(isPrivateIpAddress(address)).toBe(false);
  });
});

describe("safe fetch: which addresses it connects to", () => {
  it.each([
    "127.0.0.1",
    "10.0.0.5",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:10.0.0.1",
  ])("refuses a name that resolves to %s", async (address) => {
    const connections = redirectConnectionsHere();
    const { lookup } = fakeLookup({ "inside.example": [[address]] });
    const safeFetch = createSafeFetch({ allowPrivateNetwork: false, lookup });

    await expect(safeFetch("http://inside.example/", init())).rejects.toThrow(UnsafeAddressError);
    expect(connections).toEqual([]);
  });

  it("refuses a name if only one of its addresses is private", async () => {
    const { lookup } = fakeLookup({ "mixed.example": [[PUBLIC_ADDRESS, "10.0.0.5"]] });
    const safeFetch = createSafeFetch({ allowPrivateNetwork: false, lookup });

    await expect(safeFetch("http://mixed.example/", init())).rejects.toThrow(UnsafeAddressError);
  });

  // With the real DNS lookup: none of these leaves the machine.
  it.each([
    "http://localhost/",
    "http://127.0.0.1/",
    "http://2130706433/",
    "http://0x7f.1/",
    "http://0177.0.0.1/",
    "http://[::1]/",
    "http://[::ffff:10.0.0.1]/",
  ])("refuses %s", async (url) => {
    await expect(createSafeFetch({ allowPrivateNetwork: false })(url, init())).rejects.toThrow(UnsafeAddressError);
  });

  it.each([
    "ftp://site.example/",
    "file:///etc/passwd",
    "http://user:secret@site.example/",
    "http://user@site.example/",
  ])("refuses %s, also when private addresses are allowed", async (url) => {
    const { lookup, asked } = fakeLookup({ "site.example": [[PUBLIC_ADDRESS]] });
    const error = await createSafeFetch({ allowPrivateNetwork: true, lookup })(url, init()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnsafeAddressError);
    expect(String(error)).not.toContain("secret");
    expect(asked).toEqual([]);
  });

  it("connects to the address it checked, not to what the name resolves to next", async () => {
    const connections = redirectConnectionsHere();
    const port = await serve((request, response) => response.end(request.headers.host));
    const { lookup, asked } = fakeLookup({ "site.example": [[PUBLIC_ADDRESS], ["127.0.0.1"]] });
    const safeFetch = createSafeFetch({ allowPrivateNetwork: false, lookup });

    const response = await safeFetch(`http://site.example:${port}/`, init());

    expect(connections).toEqual([[PUBLIC_ADDRESS]]);
    expect(asked).toEqual(["site.example"]);
    expect(response.body).toBe(`site.example:${port}`);
  });

  it("checks the target of a redirect", async () => {
    const connections = redirectConnectionsHere();
    const paths: string[] = [];
    const port = await serve((request, response) => {
      paths.push(request.url!);
      response.writeHead(302, { Location: `http://${request.url!.slice(1)}/secret` }).end();
    });
    const { lookup } = fakeLookup({ "site.example": [[PUBLIC_ADDRESS]], "inside.example": [["10.0.0.5"]] });
    const safeFetch = createSafeFetch({ allowPrivateNetwork: false, lookup });

    for (const target of ["inside.example", "169.254.169.254", "[::1]"]) {
      await expect(safeFetch(`http://site.example:${port}/${target}`, init())).rejects.toThrow(UnsafeAddressError);
    }
    expect(paths).toHaveLength(3);
    expect(connections).toEqual([[PUBLIC_ADDRESS], [PUBLIC_ADDRESS], [PUBLIC_ADDRESS]]);
  });

  it("resolves the name again for each redirect", async () => {
    redirectConnectionsHere();
    const port = await serve((_, response) => response.writeHead(302, { Location: "/next" }).end());
    const { lookup } = fakeLookup({ "site.example": [[PUBLIC_ADDRESS], ["127.0.0.1"]] });

    await expect(
      createSafeFetch({ allowPrivateNetwork: false, lookup })(`http://site.example:${port}/`, init()),
    ).rejects.toThrow(UnsafeAddressError);
  });

  it("connects to a private address when that is allowed", async () => {
    const port = await serve((_, response) => response.end("inside"));
    const safeFetch = createSafeFetch({ allowPrivateNetwork: true });

    expect((await safeFetch(`http://127.0.0.1:${port}/`, init())).body).toBe("inside");
  });

  it("checks the certificate against the name, not the address", async () => {
    const dir = mkdtempSync(join(tmpdir(), "janua-tls-"));
    const certificates = tls.getCACertificates("default");
    try {
      const [keyPath, certPath] = [join(dir, "key.pem"), join(dir, "cert.pem")];
      execFileSync(
        "openssl",
        // prettier-ignore
        ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=site.example",
          "-addext", "subjectAltName=DNS:site.example", "-keyout", keyPath, "-out", certPath],
        { stdio: "ignore" },
      );
      const cert = readFileSync(certPath, "utf8");
      const names: unknown[] = [];
      const server = https.createServer({ key: readFileSync(keyPath), cert }, (request, response) => {
        names.push((request.socket as tls.TLSSocket & { servername?: string }).servername);
        response.end("secure");
      });
      servers.push(server as unknown as http.Server);
      const port = await listen(server);
      const connections = redirectConnectionsHere();
      const { lookup } = fakeLookup({
        "site.example": [[PUBLIC_ADDRESS]],
        "other.example": [[OTHER_PUBLIC_ADDRESS]],
      });
      const safeFetch = createSafeFetch({ allowPrivateNetwork: false, lookup });

      await expect(safeFetch(`https://site.example:${port}/`, init())).rejects.toThrow("self-signed certificate");

      tls.setDefaultCACertificates([cert]);
      expect((await safeFetch(`https://site.example:${port}/`, init())).body).toBe("secure");
      await expect(safeFetch(`https://other.example:${port}/`, init())).rejects.toMatchObject({
        code: "ERR_TLS_CERT_ALTNAME_INVALID",
      });
      expect(names).toEqual(["site.example"]);
      expect(connections).toEqual([[PUBLIC_ADDRESS], [PUBLIC_ADDRESS], [OTHER_PUBLIC_ADDRESS]]);
    } finally {
      tls.setDefaultCACertificates(certificates);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("safe fetch: what it returns", () => {
  const safeFetch = createSafeFetch({ allowPrivateNetwork: true });

  it("follows five redirects and refuses the sixth", async () => {
    const port = await serve((request, response) => {
      const left = Number(request.url!.slice(1));
      if (left === 0) response.writeHead(404, { "Content-Type": "text/plain" }).end("end");
      else response.writeHead(301, { Location: String(left - 1) }).end();
    });

    expect(await safeFetch(`http://127.0.0.1:${port}/5`, init())).toEqual({
      url: `http://127.0.0.1:${port}/0`,
      status: 404,
      contentType: "text/plain",
      body: "end",
    });
    await expect(safeFetch(`http://127.0.0.1:${port}/6`, init())).rejects.toThrow(UnreadableResponseError);
  });

  it("asks for its turn before every request, also after a redirect", async () => {
    const events: string[] = [];
    const port = await serve((request, response) => {
      events.push(request.url!);
      if (request.url === "/b") response.end();
      else response.writeHead(302, { Location: "/b" }).end();
    });
    const beforeRequest = async () => void events.push("turn");

    await safeFetch(`http://127.0.0.1:${port}/a`, { ...init(), beforeRequest });

    expect(events).toEqual(["turn", "/a", "turn", "/b"]);
  });

  it("stops reading a body over the limit", async () => {
    let sent = 0;
    const port = await serve((request, response) => {
      if (request.url === "/exact") return void response.end("x".repeat(10_000));
      const timer = setInterval(() => {
        sent += 1;
        response.write("x".repeat(5_000));
      }, 1);
      response.on("close", () => clearInterval(timer));
    });

    expect((await safeFetch(`http://127.0.0.1:${port}/exact`, init())).body).toHaveLength(10_000);
    await expect(safeFetch(`http://127.0.0.1:${port}/endless`, init())).rejects.toThrow(UnreadableResponseError);
    expect(sent).toBeLessThan(100);
  });

  it.each([
    ["UTF-8 by default", "text/html", Buffer.from("café"), "café"],
    ["the Content-Type", 'text/html; charset="iso-8859-1"', Buffer.from("café", "latin1"), "café"],
    [
      "a meta tag",
      "text/html",
      Buffer.from('<meta charset="windows-1252">café', "latin1"),
      '<meta charset="windows-1252">café',
    ],
    [
      "an http-equiv meta tag",
      "text/html",
      Buffer.from('<meta http-equiv="Content-Type" content="text/html; charset=latin1">é', "latin1"),
      '<meta http-equiv="Content-Type" content="text/html; charset=latin1">é',
    ],
    ["UTF-8 when the name is unknown", "text/html; charset=nonsense", Buffer.from("café"), "café"],
  ])("decodes by %s", async (_, contentType, bytes, text) => {
    const port = await serve((_, response) => response.writeHead(200, { "Content-Type": contentType }).end(bytes));

    expect((await safeFetch(`http://127.0.0.1:${port}/`, init())).body).toBe(text);
  });

  it("refuses a compressed body, which it did not ask for", async () => {
    let accepted: unknown;
    const port = await serve((request, response) => {
      accepted = request.headers["accept-encoding"];
      response.writeHead(200, { "Content-Encoding": "gzip" }).end("x");
    });

    await expect(safeFetch(`http://127.0.0.1:${port}/`, init())).rejects.toThrow(UnreadableResponseError);
    expect(accepted).toBe("identity");
  });

  it("stops with the reason of the signal, during the DNS lookup and the response", async () => {
    const reason = new Error("stopped");
    const duringLookup = new AbortController();
    const never = createSafeFetch({ allowPrivateNetwork: false, lookup: (() => undefined) as never });
    const lookingUp = never("http://site.example/", init({ signal: duringLookup.signal }));
    duringLookup.abort(reason);
    await expect(lookingUp).rejects.toBe(reason);

    const duringResponse = new AbortController();
    const port = await serve((_, response) => {
      response.write("x");
      setTimeout(() => duringResponse.abort(reason), 20);
    });
    await expect(safeFetch(`http://127.0.0.1:${port}/`, init({ signal: duringResponse.signal }))).rejects.toBe(reason);
  });
});
