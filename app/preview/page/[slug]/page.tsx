import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { adminPreview, adminPreviewMetadata } from "@/lib/preview";
import PreviewDocument from "@/components/PreviewDocument";

/**
 * A page as it will look, for a signed-in admin — draft or published.
 *
 * Anyone else gets the site's ordinary 404, the same answer as for a slug that
 * was never used, so this route cannot be used to find out what is in draft.
 */

// Reads the admin cookie on every request; nothing here may be prerendered.
export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  return adminPreviewMetadata("page", slug);
}

export default async function AdminPagePreview({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const target = await adminPreview("page", slug);
  if (!target) notFound();
  return <PreviewDocument target={target} mode="admin" />;
}
