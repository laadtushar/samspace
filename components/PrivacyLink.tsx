"use client";

import { createContext, useContext } from "react";

/**
 * Where the privacy notice is, or null until one is published.
 *
 * Decided once in the root layout and read by the footer and the intake form,
 * which sit under many different pages. A link is only ever shown to a page
 * that exists.
 */
const PrivacyHref = createContext<string | null>(null);

export function PrivacyProvider({
  href,
  children,
}: {
  href: string | null;
  children: React.ReactNode;
}) {
  return <PrivacyHref.Provider value={href}>{children}</PrivacyHref.Provider>;
}

export const usePrivacyHref = () => useContext(PrivacyHref);
