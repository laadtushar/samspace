import { CONSENT_MAX } from "@/lib/consent";
import { REFERRAL_KEYS, REFERRAL_DETAIL_MAX } from "@/lib/referral";
import { z } from "zod";
import { safeWhatsappLink } from "@/lib/whatsapp";
import { SCHEDULING_HOSTS } from "@/lib/scheduling";
import { unconfirmedPlaceholders, placeholderRefusal } from "@/lib/placeholders";

/**
 * Server-side schemas for everything that arrives over HTTP.
 *
 * The client-side checks in the form components are a convenience for the
 * person filling it in — the API is directly reachable, so every constraint
 * that matters is restated here. Length caps in particular are load-bearing:
 * without them a script can push arbitrarily large payloads into storage.
 */

const trimmed = (max: number) => z.string().trim().max(max);

export const intakeSchema = z.object({
  name: trimmed(120).min(1, "Name is required"),
  email: trimmed(254).email("A valid email address is required"),
  gender: trimmed(40).min(1, "Gender is required"),
  age: trimmed(3)
    .regex(/^\d{1,3}$/, "Age must be a number")
    .refine((v) => Number(v) >= 13 && Number(v) <= 120, "Age must be between 13 and 120"),
  whatsapp: trimmed(20).regex(
    /^[\d+\-\s()]{7,20}$/,
    "A valid phone number is required"
  ),
  education: trimmed(200).optional().default(""),
  preferredLanguage: trimmed(60).optional().default(""),
  concerns: trimmed(5000).min(1, "Please describe your concerns"),
  slidingScale: trimmed(60).min(1, "Please select a rate"),
  studentConfirmed: z.boolean().optional().default(false),
  /*
    Asked before anything about someone's health is stored. A request without it
    is refused, and the wording shown travels with it so the record says what
    was agreed to. A form loaded before the question existed has neither.
  */
  consent: z.literal(true, {
    error: "Please tick the consent box. If you don't see one, reload the page.",
  }),
  consentText: z
    .string({ error: "Please reload the page and tick the consent box." })
    .trim()
    .min(1)
    .max(CONSENT_MAX),
  scheduling: z.enum(["booked", "skipped", ""]).optional().default(""),
  /*
    Optional. A fixed list rather than free text so the answers can be counted;
    the detail is only kept when it explains "Somewhere else".
  */
  heardFrom: z.enum([...REFERRAL_KEYS, ""]).optional().default(""),
  heardFromDetail: trimmed(REFERRAL_DETAIL_MAX).optional().default(""),
  /*
    Which money the form was showing when the rate was chosen — a record, not
    an instruction. The rupee amount in slidingScale is what is charged, and
    nothing re-derives a fee from this. Optional because a visitor at home, or
    one whose JavaScript never ran, sends no value at all.

    Bounded and shaped like a currency code so a hostile client cannot write
    arbitrary text into a column the dashboard displays.
  */
  displayCurrency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Not a currency code")
    .optional(),
});

export const contactSchema = z.object({
  name: trimmed(120).min(1, "Name is required"),
  email: trimmed(254).email("A valid email address is required"),
  message: trimmed(5000).min(1, "Message is required"),
});

// ─── Site content ──────────────────────────────────

/**
 * React does not sanitise `href`, so a stored `javascript:` URL would execute
 * for every visitor who clicks the contact card. Links that reach the public
 * site are checked against an allowlist on the way in and rendered as an empty
 * string if they fail — the components already treat that as "no link".
 */
export function safeExternalUrl(
  value: unknown,
  allowedHosts?: string[]
): string {
  if (typeof value !== "string" || value.trim() === "") return "";
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:") return "";
    if (allowedHosts && !allowedHosts.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`))) {
      return "";
    }
    return url.toString();
  } catch {
    return "";
  }
}

/**
 * Profile links, with share-tracking removed.
 *
 * Instagram hands out ?igsh= and LinkedIn ?utm_source=share_via when you use
 * their share sheets; both identify who did the sharing. Keeping them would
 * pass that on to every visitor who clicks, and the profile resolves
 * identically without them. Booking links keep their query strings, because
 * there it carries the booking details.
 */
export function safeProfileUrl(
  value: unknown,
  allowedHosts: string[]
): string {
  const url = safeExternalUrl(value, allowedHosts);
  if (!url) return "";
  const parsed = new URL(url);
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

const instagramUrl = z
  .unknown()
  .transform((v) => safeProfileUrl(v, ["instagram.com"]));

const linkedinUrl = z
  .unknown()
  .transform((v) => safeProfileUrl(v, ["linkedin.com"]));

/**
 * A link target for the /start page.
 *
 * Accepts a path on this site or an https URL, and nothing else — these are
 * rendered as anchors, so a javascript: value pasted into the dashboard would
 * execute on click for every visitor. Protocol-relative "//host" is rejected
 * too: it looks internal and is not.
 */
export function safeLinkHref(value: unknown): string {
  if (typeof value !== "string") return "";
  const v = value.trim();
  if (!v) return "";
  if (v.startsWith("//")) return "";
  if (v.startsWith("/") || v.startsWith("#")) return v.slice(0, 300);
  return safeExternalUrl(v);
}

const startLinkSchema = z.object({
  label: trimmed(80),
  description: trimmed(160),
  href: z.unknown().transform(safeLinkHref),
});

/*
  The stored key is still `calendlyUrl`, because renaming a top-level key would
  orphan the link already saved in stored content — `mergeContent` merges one
  level deep, so the old key would keep winning while the new one stayed empty.
  What it accepts is no longer Calendly-only; see lib/scheduling.ts.
*/
const bookingUrl = z
  .unknown()
  .transform((v) => safeExternalUrl(v, SCHEDULING_HOSTS));

const featureSchema = z.object({
  icon: trimmed(8),
  title: trimmed(80),
  desc: trimmed(200),
});

const serviceItemSchema = z.object({
  title: trimmed(120),
  price: trimmed(60).nullable(),
  unit: trimmed(40).nullable(),
  tags: z.array(trimmed(60)).max(20),
});

const faqItemSchema = z.object({
  question: trimmed(300),
  answer: trimmed(2000),
});

export const siteContentSchema = z.object({
  hero: z.object({
    headline: trimmed(200),
    subtext: trimmed(500),
    quoteText: trimmed(500),
  }),
  about: z.object({
    heading: trimmed(200),
    paragraph: trimmed(3000),
    features: z.array(featureSchema).max(12),
  }),
  services: z.object({
    items: z.array(serviceItemSchema).max(20),
  }),
  issues: z.object({
    heading: trimmed(200),
    intro: trimmed(1000),
    items: z.array(trimmed(200)).max(40),
  }),
  mentoring: z.object({
    heading: trimmed(200),
    subtext: trimmed(1000),
    card1Title: trimmed(200),
    card1Items: z.array(trimmed(200)).max(40),
    card2Title: trimmed(200),
    card2Items: z.array(trimmed(200)).max(40),
  }),
  faq: z.object({
    heading: trimmed(200),
    intro: trimmed(1000),
    items: z.array(faqItemSchema).max(30),
  }),
  contact: z.object({
    heading: trimmed(200),
    subtext: trimmed(1000),
    email: trimmed(254),
    phone: trimmed(40),
    whatsappLink: z.unknown().transform(safeWhatsappLink),
  }),
  social: z.object({
    instagram: instagramUrl,
    linkedin: linkedinUrl,
  }),
  startPage: z.object({
    heading: trimmed(120),
    subtext: trimmed(600),
    links: z.array(startLinkSchema).max(10),
  }),
  intakeForm: z.object({
    heading: trimmed(120),
    intro: trimmed(1500),
    assurances: z.array(trimmed(120)).max(6),
    footnote: trimmed(300),
    consent: trimmed(CONSENT_MAX).optional().default(""),
  }),
  sessionStructure: z.object({
    heading: trimmed(200),
    intro: trimmed(1000),
    steps: z
      .array(z.object({ title: trimmed(120), desc: trimmed(600) }))
      .max(8),
  }),
  sessionLength: trimmed(60),
  crisis: z.object({
    notice: trimmed(1000),
    // A helpline with no number is worse than no helpline: it reads as help
    // that exists and cannot be reached. Both fields are required.
    helplines: z
      .array(
        z.object({
          name: trimmed(120).min(1),
          number: trimmed(40).min(1),
          note: trimmed(60),
        })
      )
      .max(8),
  }),
  slidingScale: z.array(trimmed(60)).max(12),
  calendlyUrl: bookingUrl,
  studentNote: trimmed(2000),
});

// ─── Blog ──────────────────────────────────────────

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const blogPostSchema = z.object({
  id: trimmed(64).optional(),
  slug: trimmed(120)
    .min(1, "Slug is required")
    .regex(SLUG_PATTERN, "Slug may contain lowercase letters, numbers and hyphens only"),
  title: trimmed(200).min(1, "Title is required"),
  excerpt: trimmed(400).optional().default(""),
  content: trimmed(100_000).min(1, "Post content is required"),
  /*
    Same rule as a /start link, and for the same reason: a path on this site or
    an https URL, nothing else. It was https-only, which ruled out artwork
    shipped with the site — an absolute URL would have to name the production
    domain and would then be wrong on every preview deployment.
  */
  coverImage: z.unknown().transform(safeLinkHref),
  coverAlt: trimmed(200).optional().default(""),
  tags: z.array(trimmed(40)).max(12).optional().default([]),
  status: z.enum(["draft", "published"]).default("draft"),
  seoTitle: trimmed(200).optional().default(""),
  seoDescription: trimmed(400).optional().default(""),
  publishedAt: trimmed(40).optional().default(""),
}).superRefine((post, ctx) => {
  /*
    The same rule pages have (lib/page-format.ts). A draft may hold
    "[To confirm: …]" placeholders — a shipped post can arrive with gaps only the
    practitioner can fill — but a published one would show them to readers, so
    it is refused here, where every save, import and update passes.
  */
  if (post.status !== "published") return;
  const fields = [post.title, post.excerpt, post.content, post.seoTitle, post.seoDescription];
  if (fields.some((f) => unconfirmedPlaceholders(f).length > 0)) {
    ctx.addIssue({
      code: "custom",
      path: ["status"],
      message: placeholderRefusal("post"),
    });
  }
});

export type BlogPostInput = z.infer<typeof blogPostSchema>;

/** Turns a Zod error into one short, user-facing sentence. */
export function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Invalid input";
}
