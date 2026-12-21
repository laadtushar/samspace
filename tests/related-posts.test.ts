import { describe, it, expect } from "vitest";
import { relatedPosts } from "@/lib/related-posts";

const post = (slug: string, tags: string[], publishedAt: string) => ({
  slug,
  tags,
  publishedAt,
});

const posts = [
  post("current", ["Anxiety", "Overthinking"], "2026-05-01"),
  post("both-tags", ["overthinking", "anxiety"], "2026-01-01"),
  post("one-tag", ["Anxiety"], "2026-02-01"),
  post("newest-unrelated", ["Study abroad"], "2026-06-01"),
  post("older-unrelated", ["Family"], "2026-03-01"),
];

describe("relatedPosts", () => {
  it("puts the most shared tags first, then fills with the newest", () => {
    expect(relatedPosts(posts[0], posts).map((p) => p.slug)).toEqual([
      "both-tags",
      "one-tag",
      "newest-unrelated",
    ]);
  });

  it("never suggests the post being read", () => {
    expect(relatedPosts(posts[0], posts, 10).map((p) => p.slug)).not.toContain(
      "current"
    );
  });

  it("returns nothing when there is nothing else", () => {
    expect(relatedPosts(posts[0], [posts[0]])).toEqual([]);
  });

  it("leaves the list it was given in its original order", () => {
    const before = posts.map((p) => p.slug);
    relatedPosts(posts[0], posts);
    expect(posts.map((p) => p.slug)).toEqual(before);
  });
});
