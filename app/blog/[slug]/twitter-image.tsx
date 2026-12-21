import { shareImageMetadata, shareImageResponse } from "@/lib/share-image/post";

/**
 * The same card for X, which reads twitter:image before og:image. Written out
 * rather than re-exported from opengraph-image.tsx: Next reads a metadata
 * image file's exports from its own source.
 */

export const contentType = "image/png";

// Drawn per request, so an edited title reaches the card without a deploy.
// The response's own cache headers still let the CDN hold it for five minutes.
export const dynamic = "force-dynamic";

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
