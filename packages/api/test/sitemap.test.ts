import { describe, expect, it } from "vitest";
import { MarkupError } from "../src/clients/crawler/markup-util.js";
import { parseSitemap } from "../src/clients/crawler/sitemap.js";

const XMLNS = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

describe("parseSitemap", () => {
  it("reads the pages of a URL set", () => {
    const xml = `<?xml version="1.0"?><urlset ${XMLNS}>
      <url><loc> https://site.example/a?x=1&amp;y=2 </loc><lastmod>2026-01-01</lastmod></url>
      <url><loc><![CDATA[https://site.example/b]]></loc><image:image><image:loc>https://site.example/i.png</image:loc></image:image></url>
      <url><lastmod>2026-01-01</lastmod></url>
    </urlset>`;
    expect(parseSitemap(xml, 100)).toEqual({
      pages: ["https://site.example/a?x=1&y=2", "https://site.example/b"],
      sitemaps: [],
    });
  });

  it("reads the sitemaps of an index", () => {
    const xml = `<sitemapindex ${XMLNS}><sitemap><loc>https://site.example/one.xml</loc></sitemap></sitemapindex>`;
    expect(parseSitemap(xml, 100)).toEqual({ pages: [], sitemaps: ["https://site.example/one.xml"] });
  });

  it.each(["", "not xml", "\u001f\ufffd\b", "<html><body><url><loc>x</loc></url></body></html>", "{}"])(
    "says that %j is no sitemap",
    (text) => {
      expect(parseSitemap(text, 100)).toBeUndefined();
    },
  );

  it("finds nothing in a sitemap that is cut off", () => {
    expect(parseSitemap("<urlset><url><loc>", 100)).toEqual({ pages: [], sitemaps: [] });
  });

  it("takes no more entries than asked for, also from a very long sitemap", () => {
    const startedAt = performance.now();
    const pages = parseSitemap(`<urlset>${"<url><loc>x</loc></url>".repeat(200_000)}</urlset>`, 150_000)?.pages;
    expect(pages).toHaveLength(150_000);
    expect(performance.now() - startedAt).toBeLessThan(2_000);
  });

  it("refuses a sitemap that is nested very deeply, at once", () => {
    const startedAt = performance.now();
    expect(() => parseSitemap("<br>".repeat(500_000), 100)).toThrow(MarkupError);
    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });
});
