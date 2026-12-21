import { PRIVACY_SLUG } from "@/lib/consent";

/** The page written for Indians living outside India. */
export const ABROAD_SLUG = "therapy-for-indians-abroad";

/**
 * Pages the footer links to, in order, each with the short label it is linked
 * by. A page's own heading is a sentence, too long to sit beside "Home".
 */
export const FOOTER_PAGES = [
  { slug: ABROAD_SLUG, label: "For Indians abroad" },
  { slug: PRIVACY_SLUG, label: "Privacy" },
] as const;

export interface FooterLink {
  href: string;
  label: string;
}

/** Only pages that are published: a footer link never leads to a 404. */
export function footerLinks(published: readonly { slug: string }[]): FooterLink[] {
  const live = new Set(published.map((page) => page.slug));
  return FOOTER_PAGES.filter((page) => live.has(page.slug)).map((page) => ({
    href: `/${page.slug}`,
    label: page.label,
  }));
}
