import { Parser } from "htmlparser2";
import { describe, expect, it, vi } from "vitest";
import { MarkupError } from "../src/clients/crawler/markup-util.js";
import { parseSitemap } from "../src/clients/crawler/sitemap.js";

const signal = new AbortController().signal;

const XMLNS = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

describe("parseSitemap", () => {
  it("reads the pages of a URL set", async () => {
    const xml = `<?xml version="1.0"?><urlset ${XMLNS}>
      <url><loc> https://site.example/a?x=1&amp;y=2 </loc><lastmod>2026-01-01</lastmod></url>
      <url><loc><![CDATA[https://site.example/b]]></loc><image:image><image:loc>https://site.example/i.png</image:loc></image:image></url>
      <url><lastmod>2026-01-01</lastmod></url>
    </urlset>`;
    expect(await parseSitemap(xml, 100, signal)).toEqual({
      pages: ["https://site.example/a?x=1&y=2", "https://site.example/b"],
      sitemaps: [],
    });
  });

  it("reads the sitemaps of an index", async () => {
    const xml = `<sitemapindex ${XMLNS}><sitemap><loc>https://site.example/one.xml</loc></sitemap></sitemapindex>`;
    expect(await parseSitemap(xml, 100, signal)).toEqual({ pages: [], sitemaps: ["https://site.example/one.xml"] });
  });

  it.each(["", "not xml", "\u001f\ufffd\b", "<html><body><url><loc>x</loc></url></body></html>", "{}"])(
    "says that %j is no sitemap",
    async (text) => {
      expect(await parseSitemap(text, 100, signal)).toBeUndefined();
    },
  );

  it("finds nothing in a sitemap that is cut off", async () => {
    expect(await parseSitemap("<urlset><url><loc>", 100, signal)).toEqual({ pages: [], sitemaps: [] });
  });

  it("takes no more entries than asked for, also from a very long sitemap", async () => {
    const startedAt = performance.now();
    const xml = `<urlset><url>${"<loc>x</loc>".repeat(20_000)}</url></urlset>`;
    const pages = (await parseSitemap(xml, 15_000, signal))?.pages;
    expect(pages).toHaveLength(15_000);
    expect(performance.now() - startedAt).toBeLessThan(3_000);
  });

  it("refuses a sitemap that is nested very deeply, at once", async () => {
    const write = vi.spyOn(Parser.prototype, "write");
    await expect(parseSitemap("<br>".repeat(500_000), 100, signal)).rejects.toThrow(MarkupError);
    // After the first of over 60 pieces.
    expect(write).toHaveBeenCalledTimes(1);
    write.mockRestore();
  });
});
