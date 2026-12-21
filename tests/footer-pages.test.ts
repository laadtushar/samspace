import { describe, expect, it } from "vitest";
import { ABROAD_SLUG, footerLinks } from "@/lib/footer-pages";
import { STARTER_PAGES } from "@/lib/starter-pages";

describe("footer page links", () => {
  it("links nothing until a page is published", () => {
    expect(footerLinks([])).toEqual([]);
  });

  it("links only the listed pages, in the footer's order", () => {
    const published = [{ slug: "privacy" }, { slug: "fees" }, { slug: ABROAD_SLUG }];
    expect(footerLinks(published)).toEqual([
      { href: `/${ABROAD_SLUG}`, label: "For Indians abroad" },
      { href: "/privacy", label: "Privacy" },
    ]);
  });

  it("names a page that ships with the site", () => {
    expect(STARTER_PAGES.map((page) => page.slug)).toContain(ABROAD_SLUG);
  });
});
