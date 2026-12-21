"use client";

import { createContext, useContext } from "react";
import Link from "next/link";
import { PRIVACY_SLUG } from "@/lib/consent";
import type { FooterLink } from "@/lib/footer-pages";

/**
 * Which footer pages are published.
 *
 * Decided once in the root layout and read by the footer and the intake form,
 * which sit under many different pages.
 */
const FooterLinks = createContext<FooterLink[]>([]);

export function FooterPagesProvider({
  links,
  children,
}: {
  links: FooterLink[];
  children: React.ReactNode;
}) {
  return <FooterLinks.Provider value={links}>{children}</FooterLinks.Provider>;
}

/** Where the privacy notice is, or null until one is published. */
export const usePrivacyHref = () =>
  useContext(FooterLinks).find((link) => link.href === `/${PRIVACY_SLUG}`)?.href ??
  null;

export function FooterPageLinks({ className }: { className: string }) {
  return useContext(FooterLinks).map((link) => (
    <Link key={link.href} href={link.href} className={className}>
      {link.label}
    </Link>
  ));
}
