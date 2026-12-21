import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  unfilledInContent,
  unfilledMessage,
  unfilledRateTokens,
} from "@/lib/token-check";
import { defaultContent } from "@/lib/default-content";

/**
 * A price placeholder with nothing behind it shows as written on the public
 * site. These hold the line where copy is saved.
 */

const WITH_STUDENT = ["₹500 (Student)", "₹800", "₹1000"];
const NO_STUDENT = ["₹800", "₹900", "₹1000"];
const FAQ = {
  ...defaultContent.faq,
  items: [
    {
      question: "How much does a session cost?",
      answer: "The {{rate.student}} rate is reserved for students.",
    },
  ],
};

describe("finding placeholders with no value", () => {
  it("accepts the student placeholder only while a student rate exists", () => {
    expect(unfilledRateTokens(FAQ, WITH_STUDENT)).toEqual([]);
    expect(unfilledRateTokens(FAQ, NO_STUDENT)).toEqual([
      { path: "items[0].answer", token: "{{rate.student}}" },
    ]);
  });

  it("catches a mistyped price name and ignores braces that are not prices", () => {
    const text = "{{rate.rnage}} {{rates.range}} {{ rate.range }} {{session.length}}";
    expect(unfilledRateTokens(text, NO_STUDENT).map((f) => f.token)).toEqual([
      "{{rate.rnage}}",
      "{{rates.range}}",
    ]);
  });

  it("names the FAQ question, and skips the student note nobody is shown", () => {
    const content = {
      ...defaultContent,
      slidingScale: NO_STUDENT,
      studentNote: "Pay {{rate.student}}",
      faq: FAQ,
    };
    const found = unfilledInContent(content);
    expect(found).toEqual([
      { where: 'the FAQ "How much does a session cost?"', token: "{{rate.student}}" },
    ]);
    expect(unfilledMessage(found)).toContain("labelled Student");
  });

  it("has nothing to say about the shipped copy", () => {
    expect(unfilledInContent(defaultContent)).toEqual([]);
  });
});

// ─── The three save routes ─────────────────────────

let stored: { slidingScale: string[] } = { slidingScale: WITH_STUDENT };
let posts: Record<string, unknown>[] = [];
let readFails = false;
const saveContent = vi.fn();
const savePost = vi.fn(async (p: Record<string, unknown>) => p);
const savePage = vi.fn(async (p: Record<string, unknown>) => p);

vi.mock("@/lib/admin-guard", () => ({ requireAdmin: async () => null }));
vi.mock("next/cache", () => ({
  revalidatePath: () => undefined,
  revalidateTag: () => undefined,
  unstable_cache: (fn: (...a: unknown[]) => unknown) => fn,
}));
vi.mock("@/lib/content", () => ({
  defaultContent: {},
  getContent: async () => {
    if (readFails) throw new Error("unreachable");
    return stored;
  },
  saveContent: (c: unknown) => saveContent(c),
}));
vi.mock("@/lib/blog", () => ({
  getAllPosts: async () => [],
  getPublishedPosts: async () => posts,
  getPostBySlug: async () => null,
  savePost: (p: Record<string, unknown>) => savePost(p),
  deletePost: async () => undefined,
}));
vi.mock("@/lib/pages", () => ({
  getAllPages: async () => [],
  getPublishedPages: async () => [],
  getPageBySlug: async () => null,
  savePage: (p: Record<string, unknown>) => savePage(p),
  deletePage: async () => undefined,
}));

const contentRoute = await import("@/app/api/admin/content/route");
const blogRoute = await import("@/app/api/admin/blog/route");
const pagesRoute = await import("@/app/api/admin/pages/route");

const post = (body: unknown) =>
  new Request("https://example.test/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const siteContent = (over: Record<string, unknown>) => ({ ...defaultContent, ...over });
const writing = (over: Record<string, unknown> = {}) => ({
  slug: "about-fees",
  title: "About fees",
  content: "Students pay {{rate.student}}.",
  coverImage: "",
  status: "published",
  ...over,
});

beforeEach(() => {
  stored = { slidingScale: WITH_STUDENT };
  posts = [];
  readFails = false;
  saveContent.mockClear();
  savePost.mockClear();
  savePage.mockClear();
});

describe("saving site content", () => {
  it("refuses to remove the student rate while the FAQ still uses it", async () => {
    const res = await contentRoute.POST(
      post(siteContent({ slidingScale: NO_STUDENT, faq: FAQ }))
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("How much does a session cost?");
    expect(saveContent).not.toHaveBeenCalled();
  });

  it("saves once the wording no longer needs it", async () => {
    const res = await contentRoute.POST(post(siteContent({ slidingScale: NO_STUDENT })));
    expect(res.status).toBe(200);
    expect(saveContent).toHaveBeenCalledOnce();
  });

  it("refuses to break a published post", async () => {
    posts = [writing()];
    const res = await contentRoute.POST(post(siteContent({ slidingScale: NO_STUDENT })));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('the post "About fees"');
  });

  it("is not blocked by a post that was already broken", async () => {
    stored = { slidingScale: NO_STUDENT };
    posts = [writing()];
    const res = await contentRoute.POST(post(siteContent({ slidingScale: NO_STUDENT })));
    expect(res.status).toBe(200);
  });

  it("still saves when the stored copy cannot be read", async () => {
    readFails = true;
    const res = await contentRoute.POST(post(siteContent({ slidingScale: NO_STUDENT })));
    expect(res.status).toBe(200);
  });
});

describe.each([
  ["post", () => blogRoute, savePost],
  ["page", () => pagesRoute, savePage],
])("saving a %s", (_kind, route, save) => {
  beforeEach(() => {
    stored = { slidingScale: NO_STUDENT };
  });

  it("will not publish a placeholder with no value", async () => {
    const res = await route().POST(post(writing()));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("{{rate.student}}");
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps it as a draft", async () => {
    const res = await route().POST(post(writing({ status: "draft" })));
    expect(res.status).toBe(200);
    expect(save).toHaveBeenCalledOnce();
  });
});
