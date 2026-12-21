import type { BlogPost } from "@/lib/blog-format";

/**
 * The posts to offer a reader at the end of one.
 *
 * Most shared tags first, newest among equals. A post that shares nothing still
 * gets suggestions, so no page is a dead end. Pure, so it can be tested without
 * a database.
 */
export function relatedPosts<
  T extends Pick<BlogPost, "slug" | "tags" | "publishedAt">,
>(current: Pick<BlogPost, "slug" | "tags">, posts: readonly T[], limit = 3): T[] {
  const own = new Set(current.tags.map((tag) => tag.toLowerCase()));
  const shared = (post: T) =>
    post.tags.filter((tag) => own.has(tag.toLowerCase())).length;

  return posts
    .filter((post) => post.slug !== current.slug)
    .sort(
      (a, b) =>
        shared(b) - shared(a) || b.publishedAt.localeCompare(a.publishedAt)
    )
    .slice(0, limit);
}
