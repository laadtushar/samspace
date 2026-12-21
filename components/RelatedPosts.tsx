import Link from "next/link";
import type { BlogPost } from "@/lib/blog-format";

/** "Read next" under a post. Expects posts whose tokens are already filled. */
export default function RelatedPosts({ posts }: { posts: BlogPost[] }) {
  if (posts.length === 0) return null;

  return (
    <aside
      aria-labelledby="read-next"
      className="max-w-2xl mx-auto px-6 pb-24 -mt-8"
    >
      <h2 id="read-next" className="font-serif text-2xl text-forest mb-6">
        Read next
      </h2>
      <ul className="space-y-5">
        {posts.map((post) => (
          <li key={post.slug}>
            <Link href={`/blog/${post.slug}`} className="group block">
              <span className="font-serif text-lg text-forest group-hover:text-clay transition-colors">
                {post.title}
              </span>
              <span className="block font-sans text-sm text-forest/60 mt-1">
                {post.excerpt}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </aside>
  );
}
