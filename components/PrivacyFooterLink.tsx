"use client";

import Link from "next/link";
import { usePrivacyHref } from "./PrivacyLink";

export default function PrivacyFooterLink({ className }: { className: string }) {
  const href = usePrivacyHref();
  if (!href) return null;
  return (
    <Link href={href} className={className}>
      Privacy
    </Link>
  );
}
