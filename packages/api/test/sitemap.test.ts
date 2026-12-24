import { describe, expect, it } from "vitest";
import { parseSitemap } from "../src/clients/crawler/sitemap.js";

const XMLNS = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

describe("parseSitemap", () => {
  it("reads the pages of a URL set", () => {
    const xml = `<?xml version="1.0"?><urlset ${XMLNS}>
      <url><loc> https://site.example/a?x=1&amp;y=2 </loc><lastmod>2026-01-01</lastmod></url>
      <url><loc><![CDATA[https://site.example/b]]></loc><image:image><image:loc>https://site.example/i.png</image:loc></image:image></url>
      <url><lastmod>2026-01-01</lastmod></url>
    </urlset>`;
    expect(parseSitemap(xml)).toEqual({
      pages: ["https://site.example/a?x=1&y=2", "https://site.example/b"],
      sitemaps: [],
    });
  });

  it("reads the sitemaps of an index", () => {
    const xml = `<sitemapindex ${XMLNS}><sitemap><loc>https://site.example/one.xml</loc></sitemap></sitemapindex>`;
    expect(parseSitemap(xml)).toEqual({ pages: [], sitemaps: ["https://site.example/one.xml"] });
  });

  it.each(["", "not xml", "<html><body><url><loc>x</loc></url></body></html>", "<urlset><url><loc>", "{}"])(
    "finds nothing in %j",
    (text) => {
      expect(parseSitemap(text)).toEqual({ pages: [], sitemaps: [] });
    },
  );
});
