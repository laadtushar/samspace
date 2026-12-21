import { shareImageMetadata, shareImageResponse } from "@/lib/share-image/post";

/**
 * Each post's link preview (WhatsApp, LinkedIn, Facebook): its title on the
 * brand card. The drawing lives in lib/share-image; twitter-image.tsx serves
 * the same card.
 *
 * Next only uses this file when the page's generateMetadata leaves
 * openGraph.images unset — an explicit `images` on the same segment wins over
 * the file (mergeStaticMetadata in next/dist/lib/metadata/resolve-metadata.js).
 * That is why shareImage() returns no `images` key at all for an SVG cover.
 */

export const contentType = "image/png";

// Drawn per request, so an edited title reaches the card without a deploy.
// The response's own cache headers still let the CDN hold it for five minutes.
export const dynamic = "force-dynamic";

/** Per-post alt text; a static `alt` export could only say the same thing for every post. */
export function generateImageMetadata({ params }: { params: { slug: string } }) {
  return shareImageMetadata(params.slug);
}

export default async function Image({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return shareImageResponse(slug);
}
