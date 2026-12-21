"use client";

import { useState, useEffect, useRef, useMemo, useCallback, useId } from "react";
import { motion, AnimatePresence } from "framer-motion";
import type { StoredRate } from "@/lib/fx-store";
import Image from "next/image";
import { BRAND } from "@/lib/brand";
import type { CountryPreview } from "@/lib/country-preview";
import { mappedCountries } from "@/lib/country-currency";
import {
  rateAgeDays,
  rateIsFresh,
  MAX_MANUAL_RATE_AGE_DAYS,
} from "@/lib/convert";
import {
  anyRejectedWith,
  everyFailed,
  toSection,
  valueOr,
} from "@/lib/dashboard-load";
import {
  LogOut,
  Users,
  UserCheck,
  CalendarDays,
  FileText,
  Newspaper,
  Settings,
  ChevronDown,
  ChevronUp,
  Save,
  Loader2,
  Check,
  Download,
  Plus,
  Pencil,
  Trash2,
  ArrowLeft,
  Upload,
  AlertCircle,
  Eye,
  EyeOff,
  X,
  Shield,
  UserPlus,
  KeyRound,
  Files,
  Link2,
  Copy,
  ExternalLink,
  Ban,
  Share2,
} from "lucide-react";
import { providerFor, SCHEDULING_PROVIDERS } from "@/lib/scheduling";
import { whatsappLinkProblem } from "@/lib/whatsapp";
import {
  parseRate,
  formatRate,
  splitRate,
  isStudentRate,
  priceRangeOf,
} from "@/lib/rates";
import { TOKENS, fillTokens, rateValues } from "@/lib/tokens";
import { auditPrices, auditPosts, groupFindings } from "@/lib/price-audit";
import { parsePath, valueAtPath, withValueAtPath } from "@/lib/content-path";
import { defaultContent } from "@/lib/default-content";
import { slugify, readingMinutes, type BlogPost } from "@/lib/blog-format";
import { SLUG_PATTERN } from "@/lib/validation";
import {
  pageSlugProblem,
  unconfirmedPlaceholders,
  type Page,
} from "@/lib/page-format";
import { PAGE_TOKENS } from "@/lib/pages-public";
import { describeReferral } from "@/lib/referral";

type AdminTab =
  | "submissions"
  | "clients"
  | "sessions"
  | "content"
  | "blog"
  | "pages"
  | "settings"
  | "team";

/** Who is signed in, as the auth endpoints report it. */
interface AdminMe {
  name: string;
  email: string | null;
  role: "owner" | "member";
  legacy: boolean;
}

/** One administrator, as the Team tab lists them. */
interface AdminAccount {
  id: string;
  email: string;
  name: string;
  role: "owner" | "member";
  created_at: string;
  last_login_at: string | null;
  disabled_at: string | null;
  active: boolean;
}

/**
 * The submissions endpoint reads both stores and reports any it could not
 * reach, so a short list is never mistaken for a quiet week.
 */
interface SubmissionsResponse {
  submissions: Submission[];
  unavailable: ("database" | "archive")[];
}

interface Submission {
  id: string;
  timestamp: string;
  name: string;
  email: string;
  gender: string;
  age: string;
  whatsapp: string;
  education: string;
  preferredLanguage: string;
  concerns: string;
  slidingScale: string;
  studentConfirmed?: boolean;
  scheduling?: string;
  heardFrom?: string;
  heardFromDetail?: string;
  consentAt?: string;
  consentText?: string;
  clientId?: string | null;
}

/** The editor keeps tags as raw text so a half-typed comma list isn't destroyed. */
interface PostForm {
  id?: string;
  slug: string;
  title: string;
  excerpt: string;
  content: string;
  coverImage: string;
  coverAlt: string;
  tagsText: string;
  status: "draft" | "published";
  seoTitle: string;
  seoDescription: string;
  publishedAt: string;
}

const emptyPost = (): PostForm => ({
  slug: "",
  title: "",
  excerpt: "",
  content: "",
  coverImage: "",
  coverAlt: "",
  tagsText: "",
  status: "draft",
  seoTitle: "",
  seoDescription: "",
  publishedAt: "",
});

const toForm = (post: BlogPost): PostForm => ({
  id: post.id,
  slug: post.slug,
  title: post.title,
  excerpt: post.excerpt,
  content: post.content,
  coverImage: post.coverImage,
  coverAlt: post.coverAlt,
  tagsText: (post.tags || []).join(", "),
  status: post.status,
  seoTitle: post.seoTitle,
  seoDescription: post.seoDescription,
  publishedAt: post.publishedAt,
});

const parseTags = (text: string) =>
  text
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

/** Marks a 401 so callers can drop back to the login screen instead of showing an error. */
const SESSION_MINUTES_LABEL = "50 minutes";

/** One place that decides how a session time reads, so nothing can disagree. */
function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

class SessionExpired extends Error {}

async function errorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json();
    if (body && typeof body.error === "string") return body.error;
  } catch {
    // Non-JSON error bodies (proxy/HTML error pages) fall through to the fallback.
  }
  return fallback;
}

async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  if (res.status === 401) throw new SessionExpired();
  return res;
}

/**
 * One section's loading failure, shown where that section would have been.
 *
 * Deliberately not a page-level banner. A failure that covers the whole screen
 * says "the dashboard is broken" when the truth is usually "one of three reads
 * did not answer" — and the other two are sitting there, loaded and useful.
 */
/** A country's settings as they are being typed, before they are saved. */
interface DraftRule {
  enabled: boolean;
  markupPercent: string;
  overrideScale: string;
}

const EMPTY_DRAFT: DraftRule = {
  enabled: false,
  markupPercent: "",
  overrideScale: "",
};

function SectionError({ message }: { message: string }) {
  return (
    <div className="mb-4 flex items-start gap-3 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
      <AlertCircle className="w-4 h-4 text-red-500 mt-0.5 flex-shrink-0" />
      <div>
        <p className="font-sans text-sm text-red-700">{message}</p>
        <p className="font-sans text-xs text-red-500/80 mt-0.5">
          This section could not be loaded — the rest of the dashboard is
          unaffected. Reload to try again.
        </p>
      </div>
    </div>
  );
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(url, init);
  if (!res.ok) {
    throw new Error(await errorMessage(res, `Request failed (${res.status})`));
  }
  return res.json() as Promise<T>;
}

/**
 * Site content, plus whether what came back is what is actually stored.
 *
 * The route serves the shipped copy when the store cannot be read, so the
 * dashboard opens during an outage instead of showing one 500 across every tab.
 * That only stays safe while the difference is visible: a save replaces the
 * stored copy wholesale, and this flag is what stops that being an accident.
 */
async function fetchContent(): Promise<{
  content: Record<string, unknown>;
  stored: boolean;
}> {
  const res = await apiFetch("/api/admin/content");
  if (!res.ok) {
    throw new Error(await errorMessage(res, `Request failed (${res.status})`));
  }
  return {
    content: (await res.json()) as Record<string, unknown>,
    stored: res.headers.get("X-Content-Stored") !== "false",
  };
}

export default function AdminPage() {
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState("");
  const [authed, setAuthed] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  /**
   * "bootstrap" while no real account exists and the shared setup password is
   * still the way in; "accounts" once someone has accepted an invitation.
   */
  const [authMode, setAuthMode] = useState<"accounts" | "bootstrap">("accounts");
  const [challenge, setChallenge] = useState<{
    challengeId: string;
    sentTo: string;
    expiresInMinutes: number;
  } | null>(null);
  const [code, setCode] = useState("");
  const [me, setMe] = useState<AdminMe | null>(null);
  const [tab, setTab] = useState<AdminTab>("submissions");
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [submissionsIncomplete, setSubmissionsIncomplete] = useState<string[]>([]);
  /** False when the editor is showing the shipped copy, not the saved one. */
  const [contentStored, setContentStored] = useState(true);
  const [content, setContent] = useState<Record<string, unknown> | null>(null);
  const [posts, setPosts] = useState<BlogPost[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  /*
    One error per section, because one section failing is not the dashboard
    failing. loadError above is kept for the case where nothing loaded at all.
  */
  const [submissionsError, setSubmissionsError] = useState("");
  const [contentError, setContentError] = useState("");
  const [postsError, setPostsError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmDeleteSubmission, setConfirmDeleteSubmission] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [clients, setClients] = useState<any[]>([]);
  const [clientsReady, setClientsReady] = useState<boolean | null>(null);
  const [clientsError, setClientsError] = useState("");
  const [openClient, setOpenClient] = useState<string | null>(null);
  const [clientHistory, setClientHistory] = useState<Record<string, any[]>>({});
  const [savingClient, setSavingClient] = useState<string | null>(null);
  const [sessions, setSessions] = useState<any[]>([]);
  const [sessionsReady, setSessionsReady] = useState<boolean | null>(null);
  const [sessionsError, setSessionsError] = useState("");
  const [booking, setBooking] = useState(false);
  const [savingSession, setSavingSession] = useState<string | null>(null);
  const [bookFor, setBookFor] = useState("");
  const [bookAt, setBookAt] = useState("");

  // ─── Blog editor state ───────────────────────────
  const [blogView, setBlogView] = useState<"list" | "editor">("list");
  const [form, setForm] = useState<PostForm>(emptyPost);
  /** Slug the post was loaded under — null while creating. Drives `previousSlug`. */
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [slugTouched, setSlugTouched] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [postSaving, setPostSaving] = useState(false);
  const [postError, setPostError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  /** Posts shipped with the site that have not been added to the blog yet. */
  const [starterRemaining, setStarterRemaining] = useState(0);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  /** Shipped posts already in the blog whose words no longer match the shipped version. */
  const [starterDiffering, setStarterDiffering] = useState<StarterDifference[]>([]);
  /** The post whose update to the shipped version is waiting for a yes. */
  const [confirmReplace, setConfirmReplace] = useState<string | null>(null);
  const [replacingSlug, setReplacingSlug] = useState<string | null>(null);
  const [replaceMessage, setReplaceMessage] = useState("");
  const [busySlug, setBusySlug] = useState<string | null>(null);
  /** The post whose share links are open in the list, if any. */
  const [sharingPost, setSharingPost] = useState<string | null>(null);
  /** Reported by the Pages tab, which keeps its own editor state. */
  const [pagesDirty, setPagesDirty] = useState(false);
  const baselineRef = useRef("");

  const endSession = useCallback(() => {
    setAuthed(false);
    setPassword("");
    setChallenge(null);
    setCode("");
    setMe(null);
    setSubmissions([]);
    setContent(null);
    setPosts([]);
    setBlogView("list");
    setAuthError("Your session expired — please log in again.");
  }, []);

  /**
   * Step one. With accounts in place this only gets as far as an emailed code;
   * the bootstrap password signs in outright, because there is nobody to email
   * until the first account exists.
   */
  const handleLogin = async () => {
    setAuthLoading(true);
    setAuthError("");
    try {
      const res = await fetch("/api/admin/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          authMode === "bootstrap" ? { password } : { email, password }
        ),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setAuthError(
          data.error ??
            (authMode === "bootstrap" ? "Invalid password" : "Invalid email or password")
        );
        return;
      }

      if (data.mfaRequired) {
        setChallenge({
          challengeId: data.challengeId,
          sentTo: data.sentTo,
          expiresInMinutes: data.expiresInMinutes,
        });
        setPassword("");
        setCode("");
        return;
      }

      setAuthed(true);
      setPassword("");
      setMe(data.user ?? { name: "Administrator", email: null, role: "owner", legacy: true });
    } catch {
      setAuthError("Connection error");
    } finally {
      setAuthLoading(false);
    }
  };

  /** Step two: the emailed code. */
  const handleVerifyCode = async () => {
    if (!challenge) return;
    setAuthLoading(true);
    setAuthError("");
    try {
      const res = await fetch("/api/admin/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: challenge.challengeId, code: code.trim() }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setAuthError(data.error ?? "That code is not right.");
        // An expired or burned code cannot be retried — send them back rather
        // than leaving them typing into a challenge that will never accept.
        if (data.restart) {
          setChallenge(null);
          setCode("");
        }
        return;
      }

      setChallenge(null);
      setCode("");
      setAuthed(true);
      setMe(data.user ?? null);
    } catch {
      setAuthError("Connection error");
    } finally {
      setAuthLoading(false);
    }
  };

  /** How many shipped posts are not in the blog yet. Owner-only endpoint. */
  const refreshStarterCount = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/blog/import");
      if (!res.ok) return;
      const data = await res.json();
      setStarterRemaining(Number(data?.remaining) || 0);
      const listed: unknown[] = Array.isArray(data?.posts) ? data.posts : [];
      setStarterDiffering(
        listed.flatMap((p) => {
          const row = p as Record<string, unknown> | null;
          return row?.state === "differs" && typeof row.slug === "string" && typeof row.title === "string"
            ? [{ slug: row.slug, title: row.title, published: row.status === "published" }]
            : [];
        })
      );
    } catch {
      // The panel simply stays hidden; nothing here is worth an error message.
    }
  }, []);

  const importStarterPosts = async () => {
    setImporting(true);
    setImportMessage("");
    try {
      const res = await fetch("/api/admin/blog/import", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setImportMessage(data.error ?? "Could not add them.");
        return;
      }

      const added = data.imported?.length ?? 0;
      const failed = data.failed?.length ?? 0;
      setImportMessage(
        failed > 0
          ? `Added ${added}. ${failed} could not be added (ref ${data.ref}).`
          : added === 0
            ? "They are all here already."
            : `Added ${added} as ${added === 1 ? "a draft" : "drafts"}. Open one to read it through.`
      );

      // Redraw from the server rather than from what we hoped happened.
      const fresh = await apiJson<BlogPost[]>("/api/admin/blog");
      setPosts(Array.isArray(fresh) ? fresh : []);
      await refreshStarterCount();
    } catch (err) {
      if (err instanceof SessionExpired) {
        endSession();
        return;
      }
      setImportMessage("Could not reach the server.");
    } finally {
      setImporting(false);
    }
  };

  /** Replaces one post's words with the version that ships with the site. */
  const replaceStarterPost = async (slug: string) => {
    setReplacingSlug(slug);
    setReplaceMessage("");
    try {
      const res = await fetch("/api/admin/blog/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ replace: [slug] }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setReplaceMessage(data.error ?? "Could not update it.");
        return;
      }
      setReplaceMessage(
        data.failed?.length > 0
          ? `Could not update it (ref ${data.ref}).`
          : "Updated. The address, publish date and cover are as they were."
      );
      setConfirmReplace(null);

      // Redraw from the server rather than from what we hoped happened.
      const fresh = await apiJson<BlogPost[]>("/api/admin/blog");
      setPosts(Array.isArray(fresh) ? fresh : []);
      await refreshStarterCount();
    } catch (err) {
      if (err instanceof SessionExpired) {
        endSession();
        return;
      }
      setReplaceMessage("Could not reach the server.");
    } finally {
      setReplacingSlug(null);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch("/api/admin/auth", { method: "DELETE" });
    } catch {
      // The cookie may already be gone; the UI must return to the login screen regardless.
    }
    setAuthed(false);
    setPassword("");
    setChallenge(null);
    setCode("");
    setMe(null);
    setSubmissions([]);
    setContent(null);
    setPosts([]);
    setBlogView("list");
    setAuthError("");
    setTab("submissions");
  };

  // A refresh shouldn't force a re-login — the cookie outlives the React state.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/auth")
      .then((r) => (r.ok ? r.json() : { authenticated: false }))
      .then((d) => {
        if (cancelled) return;
        setAuthed(Boolean(d?.authenticated));
        setMe(d?.user ?? null);
        if (d?.mode === "bootstrap" || d?.mode === "accounts") setAuthMode(d.mode);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setAuthChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!authed) return;
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    setSubmissionsError("");
    setContentError("");
    setPostsError("");
    /*
      Settled, not all. These three reads are independent, and `Promise.all`
      made them share a fate: one rejection emptied every tab and put a single
      banner over the lot. That is what a paused storage layer looked like from
      here — the clients, the sessions and the blog were all readable the whole
      time and none of them were shown.
    */
    Promise.allSettled([
      apiJson<SubmissionsResponse>("/api/admin/submissions"),
      fetchContent(),
      apiJson<BlogPost[]>("/api/admin/blog"),
    ])
      .then((results) => {
        if (cancelled) return;

        // An expired session fails all three. Sign out once rather than paint
        // three failures over a dashboard nobody is authenticated for.
        if (anyRejectedWith(results, (r) => r instanceof SessionExpired)) {
          endSession();
          return;
        }

        const [subsResult, contentResult, postsResult] = results;
        const subs = toSection(
          subsResult as PromiseSettledResult<SubmissionsResponse>,
          "Could not load submissions"
        );
        const cont = toSection(
          contentResult as PromiseSettledResult<Awaited<ReturnType<typeof fetchContent>>>,
          "Could not load site content"
        );
        const posts = toSection(
          postsResult as PromiseSettledResult<BlogPost[]>,
          "Could not load posts"
        );

        const loaded = valueOr(subs, { submissions: [], unavailable: [] });
        setSubmissions(Array.isArray(loaded?.submissions) ? loaded.submissions : []);
        // A list that is short because a store could not be read must not look
        // like a list that is short because nobody wrote in.
        setSubmissionsIncomplete(
          Array.isArray(loaded?.unavailable) && loaded.unavailable.length > 0
            ? loaded.unavailable
            : []
        );
        setSubmissionsError(subs.ok ? "" : subs.error);

        if (cont.ok) {
          setContent(cont.value.content);
          setContentStored(cont.value.stored);
        }
        setContentError(cont.ok ? "" : cont.error);

        setPosts(valueOr(posts, [] as BlogPost[]));
        setPostsError(posts.ok ? "" : posts.error);

        // Only when nothing loaded at all is this the whole page's problem.
        setLoadError(
          everyFailed([subs, cont, posts])
            ? "Could not load the dashboard"
            : ""
        );

        void refreshStarterCount();
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authed, endSession, refreshStarterCount]);

  const handleSaveContent = async () => {
    setSaving(true);
    setSaveError("");
    try {
      const res = await apiFetch("/api/admin/content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(content),
      });
      if (!res.ok) {
        setSaveError(await errorMessage(res, "Could not save changes"));
        return;
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      if (err instanceof SessionExpired) endSession();
      else setSaveError("Connection error — nothing was saved.");
    } finally {
      setSaving(false);
    }
  };

  // ─── Blog actions ────────────────────────────────
  const dirty = useMemo(
    () => blogView === "editor" && JSON.stringify(form) !== baselineRef.current,
    [blogView, form]
  );

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const confirmDiscard = () =>
    !dirty || window.confirm("This post has unsaved changes. Discard them?");

  const openEditor = (post?: BlogPost) => {
    const next = post ? toForm(post) : emptyPost();
    baselineRef.current = JSON.stringify(next);
    setForm(next);
    setEditingSlug(post ? post.slug : null);
    setSlugTouched(Boolean(post));
    setFormErrors({});
    setPostError("");
    setUploadError("");
    setBlogView("editor");
  };

  const closeEditor = () => {
    if (!confirmDiscard()) return;
    setBlogView("list");
    setPostError("");
  };

  const switchTab = (next: AdminTab) => {
    if (tab === "blog" && next !== "blog" && !confirmDiscard()) return;
    if (tab === "blog" && next !== "blog") setBlogView("list");
    if (
      tab === "pages" &&
      next !== "pages" &&
      pagesDirty &&
      !window.confirm("This page has unsaved changes. Discard them?")
    ) {
      return;
    }
    if (next === "clients" && clientsReady === null) void loadClients();
    if (next === "sessions") {
      if (sessionsReady === null) void loadSessions();
      if (clientsReady === null) void loadClients();
    }
    setTab(next);
  };

  const setField = <K extends keyof PostForm>(key: K, value: PostForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const handleTitleChange = (value: string) => {
    setForm((f) => ({
      ...f,
      title: value,
      // Only a brand-new, untouched slug follows the title; an existing post's
      // URL must never move on its own.
      slug: editingSlug === null && !slugTouched ? slugify(value) : f.slug,
    }));
  };

  const validate = (f: PostForm): Record<string, string> => {
    const errors: Record<string, string> = {};
    if (!f.title.trim()) errors.title = "Title is required";
    if (!f.slug.trim()) errors.slug = "Slug is required";
    else if (!SLUG_PATTERN.test(f.slug.trim()))
      errors.slug = "Slug may contain lowercase letters, numbers and hyphens only";
    if (!f.content.trim()) errors.content = "Post content is required";
    if (parseTags(f.tagsText).length > 12) errors.tags = "Twelve tags at most";
    return errors;
  };

  const savePost = async (override?: Partial<PostForm>) => {
    const candidate = { ...form, ...override };
    const errors = validate(candidate);
    setFormErrors(errors);
    if (Object.keys(errors).length) return false;

    setPostSaving(true);
    setPostError("");
    try {
      const res = await apiFetch("/api/admin/blog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: candidate.id,
          slug: candidate.slug.trim(),
          title: candidate.title.trim(),
          excerpt: candidate.excerpt,
          content: candidate.content,
          coverImage: candidate.coverImage,
          coverAlt: candidate.coverAlt,
          tags: parseTags(candidate.tagsText),
          status: candidate.status,
          seoTitle: candidate.seoTitle,
          seoDescription: candidate.seoDescription,
          publishedAt: candidate.publishedAt,
          ...(editingSlug ? { previousSlug: editingSlug } : {}),
        }),
      });
      if (!res.ok) {
        setPostError(await errorMessage(res, "Could not save this post"));
        return false;
      }
      const { post } = (await res.json()) as { post: BlogPost };
      setPosts((prev) => {
        const rest = prev.filter(
          (p) => p.slug !== post.slug && p.slug !== editingSlug
        );
        return [post, ...rest].sort((a, b) =>
          (b.publishedAt || b.updatedAt).localeCompare(a.publishedAt || a.updatedAt)
        );
      });
      const savedForm = toForm(post);
      baselineRef.current = JSON.stringify(savedForm);
      setForm(savedForm);
      setEditingSlug(post.slug);
      setSlugTouched(true);
      return true;
    } catch (err) {
      if (err instanceof SessionExpired) endSession();
      else setPostError("Connection error — nothing was saved.");
      return false;
    } finally {
      setPostSaving(false);
    }
  };

  const togglePublish = async (post: BlogPost) => {
    setBusySlug(post.slug);
    setPostError("");
    try {
      const res = await apiFetch("/api/admin/blog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...post,
          status: post.status === "published" ? "draft" : "published",
          previousSlug: post.slug,
        }),
      });
      if (!res.ok) {
        setPostError(await errorMessage(res, "Could not update this post"));
        return;
      }
      const { post: updated } = (await res.json()) as { post: BlogPost };
      setPosts((prev) => prev.map((p) => (p.slug === post.slug ? updated : p)));
    } catch (err) {
      if (err instanceof SessionExpired) endSession();
      else setPostError("Connection error — nothing was changed.");
    } finally {
      setBusySlug(null);
    }
  };

  const deletePost = async (slug: string) => {
    setBusySlug(slug);
    setPostError("");
    try {
      const res = await apiFetch(`/api/admin/blog?slug=${encodeURIComponent(slug)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setPostError(await errorMessage(res, "Could not delete this post"));
        return;
      }
      setPosts((prev) => prev.filter((p) => p.slug !== slug));
      setConfirmDelete(null);
    } catch (err) {
      if (err instanceof SessionExpired) endSession();
      else setPostError("Connection error — nothing was deleted.");
    } finally {
      setBusySlug(null);
    }
  };

  const handleUpload = async (file: File) => {
    setUploading(true);
    setUploadError("");
    try {
      const data = new FormData();
      data.append("file", file);
      const res = await apiFetch("/api/admin/upload", { method: "POST", body: data });
      if (!res.ok) {
        setUploadError(await errorMessage(res, "Upload failed"));
        return;
      }
      const { url } = (await res.json()) as { url: string };
      setField("coverImage", url);
    } catch (err) {
      if (err instanceof SessionExpired) endSession();
      else setUploadError("Connection error — the image was not uploaded.");
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteSubmission = async (id: string) => {
    setDeletingId(id);
    setDeleteError(null);
    try {
      const res = await apiFetch(`/api/admin/submissions?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(await errorMessage(res, "Delete failed"));
      // Drop it locally rather than refetching — the record is gone either way.
      setSubmissions((list) => list.filter((s) => s.id !== id));
      setConfirmDeleteSubmission(null);
      setExpandedId(null);
    } catch (err) {
      if (err instanceof SessionExpired) {
        endSession();
        return;
      }
      setDeleteError(id);
    } finally {
      setDeletingId(null);
    }
  };

  const loadClients = async () => {
    setClientsError("");
    try {
      const res = await apiFetch("/api/admin/clients");
      if (!res.ok) throw new Error(await errorMessage(res, "Could not load clients"));
      const body = await res.json();
      setClientsReady(body.configured);
      setClients(body.clients ?? []);
    } catch (err) {
      if (err instanceof SessionExpired) {
        endSession();
        return;
      }
      setClientsReady(true);
      setClientsError(err instanceof Error ? err.message : "Could not load clients");
    }
  };

  const openClientHistory = async (id: string) => {
    if (openClient === id) {
      setOpenClient(null);
      return;
    }
    setOpenClient(id);
    if (clientHistory[id]) return;
    try {
      const res = await apiFetch(`/api/admin/clients?id=${encodeURIComponent(id)}`);
      if (!res.ok) return;
      const body = await res.json();
      setClientHistory((h) => ({ ...h, [id]: body.submissions ?? [] }));
    } catch {
      // The row stays open with no history rather than throwing the page away.
    }
  };

  /**
   * Erasure on request. Typing the email is the confirmation: this cannot be
   * undone, and a row of similar names is easy to click wrong.
   */
  const eraseClient = async (client: { id: string; name: string; email: string }) => {
    const typed = window.prompt(
      `Delete ${client.name} for good?\n\n` +
        "This removes their record, every form they sent and all their sessions, " +
        "upcoming ones included. It cannot be undone.\n\n" +
        "Copies in your email, your calendar and the booking service are not removed.\n\n" +
        "Type their email address to confirm:"
    );
    if (typed === null) return;
    const email = client.email.toLowerCase();
    if (typed.trim().toLowerCase() !== email) {
      setClientsError("The email didn't match, so nothing was deleted.");
      return;
    }
    setSavingClient(client.id);
    setClientsError("");
    try {
      const res = await apiFetch("/api/admin/clients", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: client.id, email: client.email }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, "Could not delete"));
      // Everything already on screen about them goes too.
      setClients((list) => list.filter((c) => c.id !== client.id));
      setSubmissions((list) =>
        list.filter(
          (s) => s.clientId !== client.id && s.email.toLowerCase() !== email
        )
      );
      setSessions((list) => list.filter((x) => x.client_id !== client.id));
      setClientHistory((h) => {
        const rest = { ...h };
        delete rest[client.id];
        return rest;
      });
      setOpenClient(null);
    } catch (err) {
      if (err instanceof SessionExpired) {
        endSession();
        return;
      }
      setClientsError(err instanceof Error ? err.message : "Could not delete");
    } finally {
      setSavingClient(null);
    }
  };

  /** Saves one field. The row updates from what the server returns, not from
   *  what was typed, so the screen always shows what was actually stored. */
  const saveClient = async (id: string, fields: Record<string, string>) => {
    setSavingClient(id);
    setClientsError("");
    try {
      const res = await apiFetch("/api/admin/clients", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...fields }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, "Could not save"));
      const { client } = await res.json();
      setClients((list) =>
        list.map((c) => (c.id === id ? { ...c, ...client } : c))
      );
    } catch (err) {
      if (err instanceof SessionExpired) {
        endSession();
        return;
      }
      setClientsError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSavingClient(null);
    }
  };

  const loadSessions = async () => {
    setSessionsError("");
    try {
      const res = await apiFetch("/api/admin/sessions");
      if (!res.ok) throw new Error(await errorMessage(res, "Could not load sessions"));
      const body = await res.json();
      setSessionsReady(body.configured);
      setSessions(body.sessions ?? []);
    } catch (err) {
      if (err instanceof SessionExpired) return endSession();
      setSessionsReady(true);
      setSessionsError(err instanceof Error ? err.message : "Could not load sessions");
    }
  };

  const bookSession = async () => {
    if (!bookFor || !bookAt) {
      setSessionsError("Choose a person and a time");
      return;
    }
    setBooking(true);
    setSessionsError("");
    try {
      // datetime-local gives wall-clock time in the browser's zone; the Date
      // constructor reads it that way, and the server stores an instant.
      const res = await apiFetch("/api/admin/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: bookFor,
          clientName: clients.find((c) => c.id === bookFor)?.name ?? "",
          clientEmail: clients.find((c) => c.id === bookFor)?.email ?? "",
          startsAt: new Date(bookAt).toISOString(),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        // A clash comes back as an instant, formatted here so it reads in the
        // same timezone as the sessions listed below it.
        if (body?.clash) {
          throw new Error(
            `That overlaps your session with ${body.clash.clientName} on ${formatWhen(
              body.clash.startsAt
            )}.`
          );
        }
        throw new Error(body?.error || "Could not book");
      }
      const { notified } = await res.json();
      setBookAt("");
      await loadSessions();
      if (notified === false) {
        setSessionsError(
          "Session booked, but the confirmation email did not go out — tell them directly."
        );
      }
    } catch (err) {
      if (err instanceof SessionExpired) return endSession();
      setSessionsError(err instanceof Error ? err.message : "Could not book");
    } finally {
      setBooking(false);
    }
  };

  const saveSession = async (id: string, fields: Record<string, unknown>) => {
    setSessionsError("");
    // The row shows what the server confirmed, never what was clicked, so a
    // failed save cannot leave a tick on screen that is not in the database.
    // That honesty costs a moment of latency, which is what this marks.
    setSavingSession(id);
    try {
      const res = await apiFetch("/api/admin/sessions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          ...fields,
          // Only used when cancelling, so the person can be told.
          clientName: sessions.find((x) => x.id === id)?.client_name,
          clientEmail: sessions.find((x) => x.id === id)?.client_email,
        }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, "Could not save"));
      const { session, notified } = await res.json();
      setSessions((list) => list.map((x) => (x.id === id ? { ...x, ...session } : x)));
      if (notified === false) {
        setSessionsError("Saved, but the cancellation email did not go out.");
      }
    } catch (err) {
      if (err instanceof SessionExpired) return endSession();
      setSessionsError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSavingSession(null);
    }
  };

  const removeSession = async (id: string) => {
    try {
      const res = await apiFetch(`/api/admin/sessions?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(await errorMessage(res, "Could not remove"));
      setSessions((list) => list.filter((x) => x.id !== id));
    } catch (err) {
      if (err instanceof SessionExpired) return endSession();
      setSessionsError(err instanceof Error ? err.message : "Could not remove");
    }
  };

  const exportCSV = () => {
    if (!submissions.length) return;
    const fields = [
      "timestamp",
      "name",
      "email",
      "gender",
      "age",
      "whatsapp",
      "education",
      "preferredLanguage",
      "concerns",
      "slidingScale",
      "studentConfirmed",
      "scheduling",
      "heardFrom",
      "heardFromDetail",
      "consentAt",
      "consentText",
    ];
    // Anything a stranger typed can land in a spreadsheet cell. A value opening
    // with =, +, - or @ is read as a formula by Excel and Sheets, so =HYPERLINK(..)
    // in a name field would execute when Priyanka opens her own export. Prefixing
    // a quote makes the cell literal text.
    const cell = (value: unknown) => {
      const text = String(value ?? "");
      const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const csv = [
      fields.join(","),
      ...submissions.map((s) =>
        fields
          .map((f) => cell((s as unknown as Record<string, unknown>)[f]))
          .join(",")
      ),
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `samvriti-intake-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const wordCount = form.content.trim() ? form.content.trim().split(/\s+/).length : 0;

  // ─── Session check ───────────────────────────────
  if (authChecking) {
    return (
      <div className="min-h-screen bg-forest flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-cream/50" />
      </div>
    );
  }

  // ─── Login Screen ────────────────────────────────
  if (!authed) {
    return (
      <div className="min-h-screen bg-forest flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-cream rounded-3xl p-10 w-full max-w-sm shadow-2xl"
        >
          <h1 className="mb-4">
            <Image
              src={BRAND.lockup.src}
              alt={BRAND.alt}
              width={BRAND.lockup.width}
              height={BRAND.lockup.height}
              unoptimized
              priority
              className="h-10 w-auto mx-auto"
            />
          </h1>
          <p className="font-sans text-sm text-forest/50 text-center mb-8">
            {challenge ? "Check your email" : "Admin Dashboard"}
          </p>

          {challenge ? (
            <>
              <p className="font-sans text-sm text-forest/60 text-center mb-5 leading-relaxed">
                A six-digit code went to <strong>{challenge.sentTo}</strong>. It
                expires in {challenge.expiresInMinutes} minutes.
              </p>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                onKeyDown={(e) => e.key === "Enter" && handleVerifyCode()}
                placeholder="000000"
                className="w-full bg-white border-2 border-sage/20 rounded-xl px-4 py-3.5 font-mono text-center text-2xl tracking-[0.5em] text-forest placeholder:text-forest/20 focus:outline-none focus:border-clay/50 transition-colors mb-4"
              />
              {authError && (
                <p className="font-sans text-xs text-red-500 text-center mb-3">{authError}</p>
              )}
              <button
                onClick={handleVerifyCode}
                disabled={authLoading || code.length !== 6}
                className="w-full bg-forest text-cream font-sans text-sm font-medium py-3.5 rounded-xl hover:bg-forest-deep transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {authLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Sign in"}
              </button>
              <button
                onClick={() => {
                  setChallenge(null);
                  setCode("");
                  setAuthError("");
                }}
                className="w-full font-sans text-xs text-forest/40 hover:text-forest/70 mt-4 transition-colors"
              >
                Start again
              </button>
            </>
          ) : (
            <>
              {authMode === "accounts" && (
                <input
                  type="email"
                  value={email}
                  autoComplete="username"
                  onChange={(e) => setEmail(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleLogin()}
                  placeholder="Email address"
                  className="w-full bg-white border-2 border-sage/20 rounded-xl px-4 py-3.5 font-sans text-sm text-forest placeholder:text-forest/30 focus:outline-none focus:border-clay/50 transition-colors mb-3"
                />
              )}
              <input
                type="password"
                value={password}
                autoComplete="current-password"
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleLogin()}
                placeholder={authMode === "bootstrap" ? "Setup password" : "Password"}
                className="w-full bg-white border-2 border-sage/20 rounded-xl px-4 py-3.5 font-sans text-sm text-forest placeholder:text-forest/30 focus:outline-none focus:border-clay/50 transition-colors mb-4"
              />
              {authError && (
                <p className="font-sans text-xs text-red-500 text-center mb-3">{authError}</p>
              )}
              <button
                onClick={handleLogin}
                disabled={authLoading}
                className="w-full bg-forest text-cream font-sans text-sm font-medium py-3.5 rounded-xl hover:bg-forest-deep transition-colors flex items-center justify-center gap-2"
              >
                {authLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Login"}
              </button>
              {authMode === "bootstrap" && (
                <p className="font-sans text-xs text-forest/40 text-center mt-5 leading-relaxed">
                  This is the shared setup password. Create your own account under
                  Team once you are in — the shared one stops working then.
                </p>
              )}
            </>
          )}
        </motion.div>
      </div>
    );
  }

  // ─── Dashboard ────────────────────────────────────
  return (
    <div className="min-h-screen bg-cream">
      {/* Header */}
      <header className="bg-forest text-cream border-b border-sage/20">
        <div className="max-w-6xl mx-auto px-6 h-14 flex items-center justify-between">
          <span className="flex items-center gap-3">
            <Image
            src={BRAND.lockupReversed.src}
            alt={BRAND.alt}
            width={BRAND.lockupReversed.width}
            height={BRAND.lockupReversed.height}
            unoptimized
            className="h-7 w-auto"
          />
            <span className="font-serif text-lg font-semibold">Admin</span>
          </span>
          <div className="flex items-center gap-4">
            {me && (
              <span className="font-sans text-xs text-cream/50 hidden sm:inline">
                {me.legacy ? "Setup password" : me.name}
                {me.role === "owner" && !me.legacy && " · owner"}
              </span>
            )}
            <button
              onClick={handleLogout}
              className="font-sans text-xs text-cream/60 hover:text-cream flex items-center gap-1 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" /> Logout
            </button>
          </div>
        </div>
      </header>

      {/* Tabs */}
      <div className="max-w-6xl mx-auto px-6 pt-6 pb-16">
        <div className="flex flex-wrap gap-2 mb-6">
          {[
            { id: "submissions" as const, label: "Intake Submissions", icon: Users, count: submissions.length },
            { id: "clients" as const, label: "Clients", icon: UserCheck, count: clients.length },
            { id: "sessions" as const, label: "Sessions", icon: CalendarDays, count: sessions.length },
            { id: "content" as const, label: "Edit Content", icon: FileText },
            { id: "blog" as const, label: "Blog", icon: Newspaper, count: posts.length },
            { id: "pages" as const, label: "Pages", icon: Files },
            { id: "settings" as const, label: "Settings", icon: Settings },
            // Managing who can sign in is an owner's job, so a member is not
            // shown a tab that would only answer 403.
            ...(me?.role === "owner"
              ? [{ id: "team" as const, label: "Team", icon: Shield }]
              : []),
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => switchTab(t.id)}
              className={`font-sans text-sm px-5 py-2.5 rounded-xl flex items-center gap-2 transition-all ${
                tab === t.id
                  ? "bg-forest text-cream shadow-md"
                  : "bg-white text-forest/60 hover:bg-forest/5 border border-sage/20"
              }`}
            >
              <t.icon className="w-4 h-4" />
              {t.label}
              {t.count !== undefined && (
                <span className={`text-xs px-2 py-0.5 rounded-full ${
                  tab === t.id ? "bg-cream/20" : "bg-sage/20"
                }`}>
                  {t.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {loadError && (
          <div className="mb-6 flex items-start gap-3 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
            <AlertCircle className="w-4 h-4 text-red-500 mt-0.5 flex-shrink-0" />
            <div>
              <p className="font-sans text-sm text-red-700">{loadError}</p>
              <p className="font-sans text-xs text-red-500/80 mt-0.5">
                This is a loading failure, not an empty dashboard — reload to try again.
              </p>
            </div>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-6 h-6 animate-spin text-forest/40" />
          </div>
        ) : (
          <>
            {/* ─── Submissions Tab ──────────────── */}
            {tab === "submissions" && (
              <div>
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-serif text-xl font-semibold text-forest">
                    Therapy Intake Submissions
                  </h2>
                  {submissions.length > 0 && (
                    <button
                      onClick={exportCSV}
                      className="font-sans text-xs text-forest/50 hover:text-forest flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sage/20 hover:border-sage/40 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" /> Export CSV
                    </button>
                  )}
                </div>

                {submissionsIncomplete.length > 0 && (
                  <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 mb-4 flex items-start gap-3">
                    <AlertCircle className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
                    <p className="font-sans text-sm text-amber-900 leading-relaxed">
                      <strong>This list may be incomplete.</strong> The{" "}
                      {submissionsIncomplete
                        .map((s) => (s === "database" ? "database" : "file storage"))
                        .join(" and ")}{" "}
                      could not be read just now, so anything held only there is
                      missing from this view. Nothing has been lost — reload in a
                      few minutes. If it keeps happening, say so.
                    </p>
                  </div>
                )}

                {submissionsError && <SectionError message={submissionsError} />}

                {submissions.length === 0 && !loadError && !submissionsError ? (
                  <div className="text-center py-20 bg-white rounded-2xl border border-sage/15">
                    <Users className="w-10 h-10 text-sage/30 mx-auto mb-3" />
                    <p className="font-sans text-sm text-forest/40">No submissions yet</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {submissions.map((s) => (
                      <motion.div
                        key={s.id}
                        layout
                        className="bg-white rounded-xl border border-sage/15 overflow-hidden"
                      >
                        <button
                          onClick={() => setExpandedId(expandedId === s.id ? null : s.id)}
                          className="w-full px-5 py-4 flex items-center justify-between text-left"
                        >
                          <div className="flex items-center gap-4">
                            <div className="w-10 h-10 rounded-full bg-forest/10 flex items-center justify-center flex-shrink-0">
                              <span className="font-serif text-sm font-semibold text-forest">
                                {s.name.charAt(0).toUpperCase()}
                              </span>
                            </div>
                            <div>
                              <p className="font-sans text-sm font-medium text-forest flex items-center gap-2">
                                {s.name}
                                {s.scheduling === "booked" && (
                                  <span className="font-sans text-[10px] uppercase tracking-wider bg-clay/15 text-clay px-2 py-0.5 rounded-full">
                                    Slot booked
                                  </span>
                                )}
                                {s.studentConfirmed && (
                                  <span className="font-sans text-[10px] uppercase tracking-wider bg-sage/20 text-forest/60 px-2 py-0.5 rounded-full">
                                    Student
                                  </span>
                                )}
                              </p>
                              <p className="font-sans text-xs text-forest/40">
                                {new Date(s.timestamp).toLocaleDateString("en-IN", {
                                  day: "numeric",
                                  month: "short",
                                  year: "numeric",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                                &nbsp;·&nbsp;{s.slidingScale}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-sans text-xs text-forest/40 hidden sm:block">
                              {s.email}
                            </span>
                            {expandedId === s.id ? (
                              <ChevronUp className="w-4 h-4 text-forest/30" />
                            ) : (
                              <ChevronDown className="w-4 h-4 text-forest/30" />
                            )}
                          </div>
                        </button>

                        <AnimatePresence>
                          {expandedId === s.id && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.2 }}
                              className="overflow-hidden"
                            >
                              <div className="px-5 pb-5 pt-2 border-t border-sage/10">
                                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 mb-4">
                                  {[
                                    ["Email", s.email],
                                    ["Gender", s.gender],
                                    ["Age", s.age],
                                    ["WhatsApp", s.whatsapp],
                                    ["Education", s.education],
                                    ["Language", s.preferredLanguage],
                                    [
                                      "Heard about us",
                                      describeReferral(s.heardFrom, s.heardFromDetail),
                                    ],
                                    ["Scale", s.slidingScale],
                                    [
                                      "Student Confirmed",
                                      s.studentConfirmed ? "Yes" : "",
                                    ],
                                    [
                                      "Consent given",
                                      s.consentAt ? formatWhen(s.consentAt) : "",
                                    ],
                                    [
                                      "Scheduling",
                                      s.scheduling === "booked"
                                        ? "Slot booked"
                                        : s.scheduling === "skipped"
                                          ? "Skipped"
                                          : "",
                                    ],
                                  ].map(([label, val]) => (
                                    <div key={label}>
                                      <p className="font-sans text-[10px] text-forest/40 uppercase tracking-wider">
                                        {label}
                                      </p>
                                      <p className="font-sans text-sm text-forest">{val || "—"}</p>
                                    </div>
                                  ))}
                                </div>
                                <div className="bg-cream rounded-lg p-4">
                                  <p className="font-sans text-[10px] text-forest/40 uppercase tracking-wider mb-1">
                                    Concerns
                                  </p>
                                  <p className="font-sans text-sm text-forest/80 leading-relaxed whitespace-pre-wrap">
                                    {s.concerns}
                                  </p>
                                </div>

                                <div className="flex items-center justify-end gap-3 mt-4 pt-3 border-t border-sage/10">
                                  {deleteError === s.id && (
                                    <span className="font-sans text-xs text-red-500">
                                      Could not delete — try again.
                                    </span>
                                  )}
                                  {confirmDeleteSubmission === s.id ? (
                                    <>
                                      <span className="font-sans text-xs text-forest/60">
                                        Delete permanently? This cannot be undone.
                                      </span>
                                      <button
                                        onClick={() => setConfirmDeleteSubmission(null)}
                                        className="font-sans text-xs text-forest/50 hover:text-forest px-3 py-1.5"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        onClick={() => handleDeleteSubmission(s.id)}
                                        disabled={deletingId === s.id}
                                        className="font-sans text-xs text-white bg-red-500 hover:bg-red-600 disabled:opacity-60 px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-colors"
                                      >
                                        {deletingId === s.id ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : (
                                          <Trash2 className="w-3 h-3" />
                                        )}
                                        Delete
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      onClick={() => {
                                        setDeleteError(null);
                                        setConfirmDeleteSubmission(s.id);
                                      }}
                                      className="font-sans text-xs text-forest/45 hover:text-red-500 flex items-center gap-1.5 transition-colors"
                                    >
                                      <Trash2 className="w-3 h-3" /> Delete submission
                                    </button>
                                  )}
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </motion.div>
                    ))}
                  </div>
                )}

                {/* Legacy storage cleanup — a one-off, so it stays out of the way. */}
              </div>
            )}

            {/* ─── Content Tab ──────────────────── */}
            {tab === "content" && !content && contentError && (
              <SectionError message={contentError} />
            )}

            {tab === "content" && content && (
              <div>
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-serif text-xl font-semibold text-forest">
                    Edit Site Content
                  </h2>
                  <button
                    onClick={handleSaveContent}
                    disabled={saving}
                    className="font-sans text-sm font-medium bg-forest text-cream px-5 py-2.5 rounded-xl flex items-center gap-2 hover:bg-forest-deep transition-colors disabled:opacity-60"
                  >
                    {saved ? (
                      <><Check className="w-4 h-4" /> Saved!</>
                    ) : saving ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <><Save className="w-4 h-4" /> Save Changes</>
                    )}
                  </button>
                </div>

                {!contentStored && (
                  <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 mb-4 flex items-start gap-3">
                    <AlertCircle className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
                    <p className="font-sans text-sm text-amber-900 leading-relaxed">
                      <strong>This is the built-in copy, not your saved
                      content.</strong>{" "}
                      Your saved version could not be read just now, so the
                      fields below are the wording the site ships with. Nothing
                      has been lost. If you save from here it will replace what
                      was stored, so reload in a few minutes unless you mean to
                      do that.
                    </p>
                  </div>
                )}

                {saveError && (
                  <div className="mb-4 flex items-start gap-2 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
                    <AlertCircle className="w-4 h-4 text-red-500 mt-0.5 flex-shrink-0" />
                    <p className="font-sans text-sm text-red-700">{saveError}</p>
                  </div>
                )}

                <p className="font-sans text-xs text-forest/40 mb-6">
                  Changes go live within ~60 seconds after saving.
                </p>

                <div className="space-y-6">
                  <ContentSection title="Hero Section">
                    <ContentField
                      label="Headline"
                      value={(content as any).hero?.headline}
                      onChange={(v) =>
                        setContent({ ...content, hero: { ...(content as any).hero, headline: v } })
                      }
                    />
                    <ContentField
                      label="Subtext"
                      value={(content as any).hero?.subtext}
                      onChange={(v) =>
                        setContent({ ...content, hero: { ...(content as any).hero, subtext: v } })
                      }
                      textarea
                    />
                    <ContentField
                      label="Quote Text"
                      value={(content as any).hero?.quoteText}
                      onChange={(v) =>
                        setContent({ ...content, hero: { ...(content as any).hero, quoteText: v } })
                      }
                      textarea
                    />
                  </ContentSection>

                  <ContentSection title="About Section">
                    <ContentField
                      label="Heading"
                      value={(content as any).about?.heading}
                      onChange={(v) =>
                        setContent({ ...content, about: { ...(content as any).about, heading: v } })
                      }
                    />
                    <ContentField
                      label="Paragraph"
                      value={(content as any).about?.paragraph}
                      onChange={(v) =>
                        setContent({ ...content, about: { ...(content as any).about, paragraph: v } })
                      }
                      textarea
                    />
                  </ContentSection>

                  <ContentSection title="Issues List">
                    <ContentField
                      label="Issues (one per line)"
                      value={(content as any).issues?.items?.join("\n") || ""}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          issues: {
                            ...(content as any).issues,
                            items: v.split("\n").filter((x: string) => x.trim()),
                          },
                        })
                      }
                      textarea
                    />
                  </ContentSection>

                  {/* The address and phone number live under Settings; this is
                      the wording around them. */}
                  <ContentSection title="Contact Section">
                    <ContentField
                      label="Heading"
                      value={(content as any).contact?.heading}
                      onChange={(v) =>
                        setContent({ ...content, contact: { ...(content as any).contact, heading: v } })
                      }
                    />
                    <ContentField
                      label="Subtext"
                      value={(content as any).contact?.subtext}
                      onChange={(v) =>
                        setContent({ ...content, contact: { ...(content as any).contact, subtext: v } })
                      }
                      textarea
                      rows={2}
                    />
                  </ContentSection>

                  <ContentSection title="FAQ">
                    <p className="font-sans text-[11px] text-forest/45 leading-relaxed">
                      These appear on the site and are what search engines read as
                      the page&apos;s FAQ. Keep them true to what you actually
                      offer — the answers state your rates and confidentiality.
                    </p>
                    <ContentField
                      label="Heading"
                      value={(content as any).faq?.heading}
                      onChange={(v) =>
                        setContent({ ...content, faq: { ...(content as any).faq, heading: v } })
                      }
                    />
                    <ContentField
                      label="Intro"
                      value={(content as any).faq?.intro}
                      onChange={(v) =>
                        setContent({ ...content, faq: { ...(content as any).faq, intro: v } })
                      }
                      textarea
                      rows={2}
                    />
                    {((content as any).faq?.items || []).map((item: any, idx: number) => (
                      <div key={idx} className="bg-cream rounded-lg p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <p className="font-sans text-xs font-semibold text-forest/60">
                            Question {idx + 1}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              const items = [...((content as any).faq?.items || [])];
                              items.splice(idx, 1);
                              setContent({ ...content, faq: { ...(content as any).faq, items } });
                            }}
                            className="font-sans text-[11px] text-red-500/70 hover:text-red-500 transition-colors"
                          >
                            Remove
                          </button>
                        </div>
                        <ContentField
                          label="Question"
                          value={item.question || ""}
                          onChange={(v) => {
                            const items = [...((content as any).faq?.items || [])];
                            items[idx] = { ...items[idx], question: v };
                            setContent({ ...content, faq: { ...(content as any).faq, items } });
                          }}
                        />
                        <ContentField
                          label="Answer"
                          value={item.answer || ""}
                          onChange={(v) => {
                            const items = [...((content as any).faq?.items || [])];
                            items[idx] = { ...items[idx], answer: v };
                            setContent({ ...content, faq: { ...(content as any).faq, items } });
                          }}
                          textarea
                          rows={3}
                        />
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        const items = [
                          ...((content as any).faq?.items || []),
                          { question: "", answer: "" },
                        ];
                        setContent({ ...content, faq: { ...(content as any).faq, items } });
                      }}
                      className="font-sans text-xs text-forest/60 hover:text-forest flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sage/25 hover:border-sage/50 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add question
                    </button>
                  </ContentSection>

                  <ContentSection title="Services">
                    {((content as any).services?.items || []).map((item: any, idx: number) => (
                      <div key={idx} className="bg-cream rounded-lg p-4 space-y-3">
                        <p className="font-sans text-xs font-semibold text-forest/60">Service {idx + 1}</p>
                        <ContentField
                          label="Title"
                          value={item.title || ""}
                          onChange={(v) => {
                            const items = [...(content as any).services.items];
                            items[idx] = { ...items[idx], title: v };
                            setContent({ ...content, services: { ...(content as any).services, items } });
                          }}
                        />
                        <ContentField
                          label="Price (e.g. {{rate.range}}, a fixed amount, or leave empty)"
                          value={item.price || ""}
                          onChange={(v) => {
                            const items = [...(content as any).services.items];
                            items[idx] = { ...items[idx], price: v || null };
                            setContent({ ...content, services: { ...(content as any).services, items } });
                          }}
                        />
                        <ContentField
                          label="Tags (comma-separated)"
                          value={(item.tags || []).join(", ")}
                          onChange={(v) => {
                            const items = [...(content as any).services.items];
                            items[idx] = { ...items[idx], tags: v.split(",").map((t: string) => t.trim()).filter(Boolean) };
                            setContent({ ...content, services: { ...(content as any).services, items } });
                          }}
                        />
                      </div>
                    ))}
                  </ContentSection>

                  <ContentSection title="Mentoring">
                    <ContentField
                      label="Heading"
                      value={(content as any).mentoring?.heading}
                      onChange={(v) =>
                        setContent({ ...content, mentoring: { ...(content as any).mentoring, heading: v } })
                      }
                    />
                    <ContentField
                      label="Subtext"
                      value={(content as any).mentoring?.subtext}
                      onChange={(v) =>
                        setContent({ ...content, mentoring: { ...(content as any).mentoring, subtext: v } })
                      }
                      textarea
                    />
                    <ContentField
                      label="Card 1 Title"
                      value={(content as any).mentoring?.card1Title}
                      onChange={(v) =>
                        setContent({ ...content, mentoring: { ...(content as any).mentoring, card1Title: v } })
                      }
                    />
                    <ContentField
                      label="Card 1 Items (one per line)"
                      value={(content as any).mentoring?.card1Items?.join("\n") || ""}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          mentoring: {
                            ...(content as any).mentoring,
                            card1Items: v.split("\n").filter((x: string) => x.trim()),
                          },
                        })
                      }
                      textarea
                    />
                    <ContentField
                      label="Card 2 Title"
                      value={(content as any).mentoring?.card2Title}
                      onChange={(v) =>
                        setContent({ ...content, mentoring: { ...(content as any).mentoring, card2Title: v } })
                      }
                    />
                    <ContentField
                      label="Card 2 Items (one per line)"
                      value={(content as any).mentoring?.card2Items?.join("\n") || ""}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          mentoring: {
                            ...(content as any).mentoring,
                            card2Items: v.split("\n").filter((x: string) => x.trim()),
                          },
                        })
                      }
                      textarea
                    />
                  </ContentSection>

                </div>
              </div>
            )}

            {/* ─── Blog Tab ─────────────────────── */}
            {/* ─── Clients Tab ──────────────────── */}
            {tab === "clients" && (
              <div>
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-serif text-xl font-semibold text-forest">
                    Clients
                  </h2>
                  <button
                    onClick={loadClients}
                    className="font-sans text-xs text-forest/45 hover:text-forest transition-colors"
                  >
                    Refresh
                  </button>
                </div>

                {clientsError && (
                  <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 mb-4">
                    <p className="font-sans text-sm text-red-600">{clientsError}</p>
                  </div>
                )}

                {clientsReady === null ? (
                  <p className="font-sans text-sm text-forest/40">Loading…</p>
                ) : clientsReady === false ? (
                  <div className="bg-white border border-sage/20 rounded-xl px-5 py-8 text-center">
                    <p className="font-sans text-sm text-forest/60">
                      No database is connected yet, so there is nothing to show
                      here. Intake submissions are still being saved and appear
                      under Intake Submissions.
                    </p>
                  </div>
                ) : clients.length === 0 ? (
                  <div className="bg-white border border-sage/20 rounded-xl px-5 py-10 text-center">
                    <p className="font-serif text-lg text-forest/70 mb-1">
                      No-one here yet.
                    </p>
                    <p className="font-sans text-sm text-forest/45">
                      Everyone who fills the intake form appears here
                      automatically.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {clients.map((c) => (
                      <div
                        key={c.id}
                        className="bg-white border border-sage/20 rounded-xl overflow-hidden"
                      >
                        <button
                          onClick={() => openClientHistory(c.id)}
                          className="w-full px-5 py-4 flex items-center gap-3 text-left hover:bg-cream/40 transition-colors"
                        >
                          <span className="flex-1 min-w-0">
                            <span className="block font-sans text-sm font-medium text-forest truncate">
                              {c.name}
                            </span>
                            <span className="block font-sans text-xs text-forest/45 truncate">
                              {c.email}
                              {c.whatsapp ? ` · ${c.whatsapp}` : ""}
                            </span>
                          </span>

                          <span
                            className={`font-sans text-[10px] uppercase tracking-wider px-2 py-1 rounded ${
                              c.status === "active"
                                ? "bg-green-100 text-green-700"
                                : c.status === "enquiry"
                                  ? "bg-clay/15 text-clay"
                                  : c.status === "paused"
                                    ? "bg-amber-100 text-amber-700"
                                    : "bg-sage/20 text-forest/50"
                            }`}
                          >
                            {c.status}
                          </span>

                          {c.submission_count > 1 && (
                            <span
                              className="font-sans text-[10px] text-forest/45 bg-sage/15 px-2 py-1 rounded"
                              title={`${c.submission_count} submissions`}
                            >
                              ×{c.submission_count}
                            </span>
                          )}

                          {openClient === c.id ? (
                            <ChevronUp className="w-4 h-4 text-forest/30 flex-shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-forest/30 flex-shrink-0" />
                          )}
                        </button>

                        {openClient === c.id && (
                          <div className="px-5 pb-5 pt-1 border-t border-sage/10 space-y-4">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3">
                              <div>
                                <label className="font-sans text-[10px] text-forest/40 uppercase tracking-wider mb-1.5 block">
                                  Status
                                </label>
                                <select
                                  value={c.status}
                                  onChange={(e) =>
                                    saveClient(c.id, { status: e.target.value })
                                  }
                                  className="w-full bg-cream border border-sage/25 rounded-lg px-3 py-2 font-sans text-sm text-forest"
                                >
                                  {["enquiry", "active", "paused", "ended"].map(
                                    (v) => (
                                      <option key={v} value={v}>
                                        {v}
                                      </option>
                                    )
                                  )}
                                </select>
                              </div>

                              <div>
                                <label className="font-sans text-[10px] text-forest/40 uppercase tracking-wider mb-1.5 block">
                                  Agreed rate
                                </label>
                                <input
                                  defaultValue={c.agreed_rate ?? ""}
                                  placeholder={
                                    c.student_rate
                                      ? "Their agreed student rate"
                                      : ((content?.slidingScale as string[] | undefined)?.[0] ?? "")
                                  }
                                  onBlur={(e) =>
                                    e.target.value !== (c.agreed_rate ?? "") &&
                                    saveClient(c.id, { agreed_rate: e.target.value })
                                  }
                                  className="w-full bg-cream border border-sage/25 rounded-lg px-3 py-2 font-sans text-sm text-forest"
                                />
                              </div>

                              <div className="font-sans text-xs text-forest/45 sm:pt-6">
                                {c.student_rate && (
                                  <span className="text-clay">
                                    Confirmed student ·{" "}
                                  </span>
                                )}
                                First contact{" "}
                                {new Date(c.created_at).toLocaleDateString("en-IN", {
                                  day: "numeric",
                                  month: "short",
                                  year: "numeric",
                                })}
                              </div>
                            </div>

                            <div>
                              <label className="font-sans text-[10px] text-forest/40 uppercase tracking-wider mb-1.5 block">
                                Note (yours — never shown to them)
                              </label>
                              <textarea
                                defaultValue={c.admin_note ?? ""}
                                rows={2}
                                placeholder="Anything you want to remember before the next session."
                                onBlur={(e) =>
                                  e.target.value !== (c.admin_note ?? "") &&
                                  saveClient(c.id, { admin_note: e.target.value })
                                }
                                className="w-full bg-cream border border-sage/25 rounded-lg px-3 py-2 font-sans text-sm text-forest resize-none"
                              />
                            </div>

                            <div>
                              <p className="font-sans text-[10px] text-forest/40 uppercase tracking-wider mb-2">
                                What they wrote
                              </p>
                              {(clientHistory[c.id] ?? []).length === 0 ? (
                                <p className="font-sans text-xs text-forest/35">
                                  Loading…
                                </p>
                              ) : (
                                <div className="space-y-2">
                                  {clientHistory[c.id].map((sub) => (
                                    <div key={sub.id} className="bg-cream rounded-lg p-3">
                                      <p className="font-sans text-[10px] text-forest/40 mb-1">
                                        {new Date(sub.created_at).toLocaleDateString(
                                          "en-IN",
                                          { day: "numeric", month: "short", year: "numeric" }
                                        )}
                                        {sub.sliding_scale ? ` · asked for ${sub.sliding_scale}` : ""}
                                        {sub.scheduling === "booked" ? " · booked a slot" : ""}
                                      </p>
                                      <p className="font-sans text-sm text-forest/80 leading-relaxed whitespace-pre-wrap">
                                        {sub.concerns}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            {me?.role === "owner" && (
                              <button
                                type="button"
                                onClick={() => eraseClient(c)}
                                disabled={savingClient === c.id}
                                className="font-sans text-xs text-red-600 hover:text-red-700 underline underline-offset-2 disabled:opacity-50"
                              >
                                Delete this client and everything they sent
                              </button>
                            )}

                            {savingClient === c.id && (
                              <p className="font-sans text-xs text-forest/40 flex items-center gap-1.5">
                                <Loader2 className="w-3 h-3 animate-spin" /> Saving…
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ─── Sessions Tab ─────────────────── */}
            {tab === "sessions" && (
              <div>
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-serif text-xl font-semibold text-forest">
                    Sessions
                  </h2>
                  <button
                    onClick={loadSessions}
                    className="font-sans text-xs text-forest/45 hover:text-forest transition-colors"
                  >
                    Refresh
                  </button>
                </div>

                {sessionsError && (
                  <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 mb-4">
                    <p className="font-sans text-sm text-red-600">{sessionsError}</p>
                  </div>
                )}

                {sessionsReady === false ? (
                  <div className="bg-white border border-sage/20 rounded-xl px-5 py-8 text-center">
                    <p className="font-sans text-sm text-forest/60">
                      No database is connected yet, so sessions cannot be kept here.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Booking */}
                    <div className="bg-white border border-sage/20 rounded-xl p-5 mb-5">
                      <p className="font-sans text-xs font-semibold text-forest/60 mb-3">
                        Book a session
                      </p>
                      <div className="flex flex-wrap items-end gap-3">
                        <div className="flex-1 min-w-[180px]">
                          <label className="font-sans text-[10px] text-forest/40 uppercase tracking-wider mb-1.5 block">
                            Who
                          </label>
                          <select
                            value={bookFor}
                            onChange={(e) => setBookFor(e.target.value)}
                            className="w-full bg-cream border border-sage/25 rounded-lg px-3 py-2 font-sans text-sm text-forest"
                          >
                            <option value="">Choose someone…</option>
                            {clients.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex-1 min-w-[200px]">
                          <label className="font-sans text-[10px] text-forest/40 uppercase tracking-wider mb-1.5 block">
                            When ({SESSION_MINUTES_LABEL})
                          </label>
                          <input
                            type="datetime-local"
                            value={bookAt}
                            onChange={(e) => setBookAt(e.target.value)}
                            className="w-full bg-cream border border-sage/25 rounded-lg px-3 py-2 font-sans text-sm text-forest"
                          />
                        </div>
                        <button
                          onClick={bookSession}
                          disabled={booking}
                          className="font-sans text-sm font-medium bg-forest text-cream px-5 py-2.5 rounded-lg hover:bg-forest-deep transition-colors disabled:opacity-60 flex items-center gap-2"
                        >
                          {booking ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Plus className="w-4 h-4" />
                          )}
                          Book
                        </button>
                      </div>
                      {clients.length === 0 && (
                        <p className="font-sans text-xs text-forest/40 mt-3">
                          Nobody to book yet — people appear here once they fill the
                          intake form.
                        </p>
                      )}
                    </div>

                    {sessions.length === 0 ? (
                      <div className="bg-white border border-sage/20 rounded-xl px-5 py-10 text-center">
                        <p className="font-serif text-lg text-forest/70 mb-1">
                          Nothing booked.
                        </p>
                        <p className="font-sans text-sm text-forest/45">
                          Sessions from the last 30 days onwards show here.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {sessions.map((s) => {
                          const start = new Date(s.starts_at);
                          const past = start.getTime() < Date.now();
                          return (
                            <div
                              key={s.id}
                              className={`bg-white border rounded-xl px-5 py-4 transition-opacity ${
                                past ? "border-sage/15" : "border-sage/25"
                              } ${savingSession === s.id ? "opacity-60" : ""}`}
                            >
                              <div className="flex flex-wrap items-center gap-3">
                                <span className="flex-1 min-w-[160px]">
                                  <span className="block font-sans text-sm font-medium text-forest">
                                    {s.client_name}
                                  </span>
                                  <span className="block font-sans text-xs text-forest/45">
                                    {formatWhen(s.starts_at)}
                                    {past ? " · past" : ""}
                                  </span>
                                </span>

                                <select
                                  value={s.status}
                                  disabled={savingSession === s.id}
                                  onChange={(e) =>
                                    saveSession(s.id, { status: e.target.value })
                                  }
                                  className="bg-cream border border-sage/25 rounded-lg px-2.5 py-1.5 font-sans text-xs text-forest disabled:opacity-50"
                                >
                                  {["scheduled", "completed", "cancelled", "no_show"].map(
                                    (v) => (
                                      <option key={v} value={v}>
                                        {v.replace("_", " ")}
                                      </option>
                                    )
                                  )}
                                </select>

                                <label className="font-sans text-xs text-forest/55 flex items-center gap-1.5 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={s.paid}
                                    disabled={savingSession === s.id}
                                    onChange={(e) =>
                                      saveSession(s.id, { paid: e.target.checked })
                                    }
                                    className="w-4 h-4 accent-clay"
                                  />
                                  Paid
                                </label>

                                {savingSession === s.id && (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin text-forest/40" />
                                )}

                                <button
                                  onClick={() => removeSession(s.id)}
                                  aria-label="Remove session"
                                  className="text-forest/25 hover:text-red-500 transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* ─── Settings Tab ─────────────────── */}
            {tab === "settings" && content && (
              <div>
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-serif text-xl font-semibold text-forest">
                    Settings
                  </h2>
                  <button
                    onClick={handleSaveContent}
                    disabled={saving}
                    className="font-sans text-sm font-medium bg-forest text-cream px-5 py-2.5 rounded-xl flex items-center gap-2 hover:bg-forest-deep transition-colors disabled:opacity-60"
                  >
                    {saved ? (
                      <><Check className="w-4 h-4" /> Saved!</>
                    ) : saving ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <><Save className="w-4 h-4" /> Save Changes</>
                    )}
                  </button>
                </div>

                <p className="font-sans text-xs text-forest/40 mb-6">
                  How the site behaves — scheduling, what people pay, and how they
                  reach you. Changes go live within ~60 seconds.
                </p>

                {saveError && (
                  <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 mb-4">
                    <p className="font-sans text-sm text-red-600">{saveError}</p>
                  </div>
                )}

                <div className="space-y-6">
                  <ContentSection title="Intake Form — Opening Screen">
                    {/*
                      The one screen between a visitor and booking. It used to
                      live in the code, so changing a word meant a deployment.
                    */}
                    <ContentField
                      label="Heading"
                      value={(content as any).intakeForm?.heading || ""}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          intakeForm: { ...(content as any).intakeForm, heading: v },
                        })
                      }
                    />
                    <ContentField
                      label="Introduction"
                      value={(content as any).intakeForm?.intro || ""}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          intakeForm: { ...(content as any).intakeForm, intro: v },
                        })
                      }
                      textarea
                    />
                    <ContentField
                      label="Assurances, one per line — {{rate.range}} fills in the current scale"
                      value={((content as any).intakeForm?.assurances || []).join("\n")}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          intakeForm: {
                            ...(content as any).intakeForm,
                            assurances: v.split("\n").filter((x: string) => x.trim()),
                          },
                        })
                      }
                      textarea
                    />
                    <ContentField
                      label="Closing note"
                      value={(content as any).intakeForm?.footnote || ""}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          intakeForm: { ...(content as any).intakeForm, footnote: v },
                        })
                      }
                    />
                    <ContentField
                      label="Consent sentence beside the tick box — saved with each form. Blank uses the standard wording"
                      value={(content as any).intakeForm?.consent || ""}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          intakeForm: { ...(content as any).intakeForm, consent: v },
                        })
                      }
                      textarea
                    />
                  </ContentSection>

                  <ContentSection title="Session Length">
                    {/*
                      One field, read by the hero badge, the session card and
                      the structured data. It used to be typed into all three
                      and had already drifted into two forms.
                    */}
                    <ContentField
                      label="How long a session runs — e.g. 45–50 minutes"
                      value={(content as any).sessionLength || ""}
                      onChange={(v) => setContent({ ...content, sessionLength: v })}
                    />
                  </ContentSection>

                  <ContentSection title="Crisis Support">
                    {/*
                      The notice and the numbers under it, on the homepage. The
                      most consequential text on the site: it is what someone
                      reads on the worst day they will spend here, so a helpline
                      that changes its number is worth correcting the same day
                      rather than at the next deployment.
                    */}
                    <ContentField
                      label="Notice — shown above the numbers"
                      value={(content as any).crisis?.notice || ""}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          crisis: { ...(content as any).crisis, notice: v },
                        })
                      }
                      textarea
                    />
                    <HelplinesEditor
                      helplines={((content as any).crisis?.helplines as Helpline[]) || []}
                      onChange={(helplines) =>
                        setContent({
                          ...content,
                          crisis: { ...(content as any).crisis, helplines },
                        })
                      }
                    />
                  </ContentSection>

                  <ContentSection title="First Session Walkthrough">
                    {/*
                      Shown on the homepage under "How sessions work". It is
                      what someone reads while deciding whether to book, so it
                      is worth keeping in your own words.
                    */}
                    <ContentField
                      label="Heading"
                      value={(content as any).sessionStructure?.heading || ""}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          sessionStructure: {
                            ...(content as any).sessionStructure,
                            heading: v,
                          },
                        })
                      }
                    />
                    <ContentField
                      label="Opening paragraph"
                      value={(content as any).sessionStructure?.intro || ""}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          sessionStructure: {
                            ...(content as any).sessionStructure,
                            intro: v,
                          },
                        })
                      }
                      textarea
                    />
                    {((content as any).sessionStructure?.steps ?? []).map(
                      (step: { title: string; desc: string }, i: number) => {
                        const patch = (next: { title?: string; desc?: string }) => {
                          const steps = [
                            ...((content as any).sessionStructure?.steps ?? []),
                          ];
                          steps[i] = { ...steps[i], ...next };
                          setContent({
                            ...content,
                            sessionStructure: {
                              ...(content as any).sessionStructure,
                              steps,
                            },
                          });
                        };
                        return (
                          <div
                            key={i}
                            className="border-t border-sage/15 pt-4 space-y-3"
                          >
                            <ContentField
                              label={`Step ${i + 1} — title`}
                              value={step.title}
                              onChange={(v) => patch({ title: v })}
                            />
                            <ContentField
                              label={`Step ${i + 1} — what happens`}
                              value={step.desc}
                              onChange={(v) => patch({ desc: v })}
                              textarea
                            />
                          </div>
                        );
                      }
                    )}
                  </ContentSection>

                  <ContentSection title="Session Rates">
                    <PriceDrift
                      content={content}
                      posts={posts}
                      onFix={(path, value) => {
                        const segments = parsePath(path);
                        const next = segments
                          ? withValueAtPath(content, segments, value)
                          : null;
                        if (next) setContent(next);
                      }}
                    />
                    <RatesEditor
                      rates={((content as any).slidingScale as string[]) || []}
                      onChange={(slidingScale) =>
                        setContent({ ...content, slidingScale })
                      }
                    />
                    <ContentField
                      label="Student rate note (only shown if a rate is labelled Student)"
                      value={(content as any).studentNote || ""}
                      onChange={(v) => setContent({ ...content, studentNote: v })}
                      textarea
                    />
                    {me?.role === "owner" && <RepriceEverywhere />}
                  </ContentSection>

                  <ContentSection title="Countries quoted in their own money">
                    <CountryPricing />
                  </ContentSection>

                  <ContentSection title="Currency shown to visitors abroad">
                    <CurrencyRates />
                  </ContentSection>

                  <ContentSection title="Scheduling (Calendly)">
                    <SchedulingSettings
                      value={((content as any).calendlyUrl as string) || ""}
                      onChange={(v) => setContent({ ...content, calendlyUrl: v })}
                    />
                  </ContentSection>

                  <ContentSection title="Contact Details">
                    <ContentField
                      label="WhatsApp username or short link — open it on your phone first to check it reaches your chat; a link containing your phone number is refused; leave empty to hide the WhatsApp button"
                      value={(content as any).contact?.whatsappLink || ""}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          contact: { ...(content as any).contact, whatsappLink: v.trim() },
                        })
                      }
                      error={whatsappLinkProblem(
                        ((content as any).contact?.whatsappLink as string) || ""
                      )}
                    />
                    <ContentField
                      label="Email"
                      value={(content as any).contact?.email}
                      onChange={(v) =>
                        setContent({ ...content, contact: { ...(content as any).contact, email: v } })
                      }
                    />
                    <ContentField
                      label="Phone (kept for your reference — not shown on the site)"
                      value={(content as any).contact?.phone}
                      onChange={(v) =>
                        setContent({ ...content, contact: { ...(content as any).contact, phone: v } })
                      }
                    />
                  </ContentSection>

                  <ContentSection title="Link-in-bio page (/start)">
                    <p className="font-sans text-[11px] text-forest/45 leading-relaxed">
                      The single link to put in your Instagram bio:{" "}
                      <code className="text-forest/60">samvritispace.com/start</code>.
                      Built for someone arriving on a phone — one column, big
                      buttons, and the intake form opens on the page itself
                      rather than sending them elsewhere first. Your most recent
                      published article is added automatically.
                    </p>
                    <ContentField
                      label="Heading"
                      value={(content as any).startPage?.heading}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          startPage: { ...(content as any).startPage, heading: v },
                        })
                      }
                    />
                    <ContentField
                      label="Intro line"
                      value={(content as any).startPage?.subtext}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          startPage: { ...(content as any).startPage, subtext: v },
                        })
                      }
                      textarea
                      rows={2}
                    />

                    {((content as any).startPage?.links || []).map(
                      (link: any, idx: number) => (
                        <div key={idx} className="bg-cream rounded-lg p-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <p className="font-sans text-xs font-semibold text-forest/60">
                              Button {idx + 1}
                            </p>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => {
                                  const links = [...((content as any).startPage?.links || [])];
                                  [links[idx - 1], links[idx]] = [links[idx], links[idx - 1]];
                                  setContent({
                                    ...content,
                                    startPage: { ...(content as any).startPage, links },
                                  });
                                }}
                                className="font-sans text-[11px] text-forest/45 hover:text-forest disabled:opacity-25 transition-colors"
                              >
                                Move up
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const links = [...((content as any).startPage?.links || [])];
                                  links.splice(idx, 1);
                                  setContent({
                                    ...content,
                                    startPage: { ...(content as any).startPage, links },
                                  });
                                }}
                                className="font-sans text-[11px] text-red-500/70 hover:text-red-500 transition-colors"
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                          <ContentField
                            label="Button text"
                            value={link.label || ""}
                            onChange={(v) => {
                              const links = [...((content as any).startPage?.links || [])];
                              links[idx] = { ...links[idx], label: v };
                              setContent({
                                ...content,
                                startPage: { ...(content as any).startPage, links },
                              });
                            }}
                          />
                          <ContentField
                            label="Small print underneath"
                            value={link.description || ""}
                            onChange={(v) => {
                              const links = [...((content as any).startPage?.links || [])];
                              links[idx] = { ...links[idx], description: v };
                              setContent({
                                ...content,
                                startPage: { ...(content as any).startPage, links },
                              });
                            }}
                          />
                          <ContentField
                            label="Where it goes"
                            value={link.href || ""}
                            onChange={(v) => {
                              const links = [...((content as any).startPage?.links || [])];
                              links[idx] = { ...links[idx], href: v.trim() };
                              setContent({
                                ...content,
                                startPage: { ...(content as any).startPage, links },
                              });
                            }}
                          />
                        </div>
                      )
                    )}

                    <div className="bg-cream rounded-lg p-4">
                      <p className="font-sans text-[11px] text-forest/45 leading-relaxed">
                        For &ldquo;where it goes&rdquo;, use a page on this site
                        or a full https link. The shortcuts:{" "}
                        <code className="text-forest/60">/?intake=true</code>{" "}
                        opens the intake form,{" "}
                        <code className="text-forest/60">/blog</code> is the
                        writing, and <code className="text-forest/60">/#about</code>{" "}
                        jumps to the About section. Anything that isn&apos;t a
                        page here or an https link is discarded on save.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        const links = [
                          ...((content as any).startPage?.links || []),
                          { label: "", description: "", href: "" },
                        ];
                        setContent({
                          ...content,
                          startPage: { ...(content as any).startPage, links },
                        });
                      }}
                      className="font-sans text-xs text-forest/60 hover:text-forest flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sage/25 hover:border-sage/50 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add button
                    </button>
                  </ContentSection>

                  <ContentSection title="Social Links">
                    <p className="font-sans text-[11px] text-forest/45 leading-relaxed">
                      Shown as small icons in the footer and under the contact
                      form. Leave one blank to hide it. Share links carry tracking
                      parameters like <code className="text-forest/60">?igsh=</code>{" "}
                      or <code className="text-forest/60">?utm_source=</code> —
                      those are stripped when you save, so paste whatever the app
                      gives you.
                    </p>
                    <ContentField
                      label="Instagram profile"
                      value={(content as any).social?.instagram}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          social: { ...(content as any).social, instagram: v.trim() },
                        })
                      }
                    />
                    <ContentField
                      label="LinkedIn profile"
                      value={(content as any).social?.linkedin}
                      onChange={(v) =>
                        setContent({
                          ...content,
                          social: { ...(content as any).social, linkedin: v.trim() },
                        })
                      }
                    />
                  </ContentSection>

                </div>
              </div>
            )}

            {/* ─── Team Tab ─────────────────────── */}
            {tab === "team" && <TeamTab me={me} onSessionLost={endSession} />}

            {/* ─── Pages Tab ────────────────────── */}
            {tab === "pages" && (
              <PagesTab
                me={me}
                onSessionLost={endSession}
                onDirtyChange={setPagesDirty}
              />
            )}

            {tab === "blog" && blogView === "list" && postsError && (
              <SectionError message={postsError} />
            )}

            {tab === "blog" && blogView === "list" && (
              <div>
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-serif text-xl font-semibold text-forest">Blog Posts</h2>
                  <button
                    onClick={() => openEditor()}
                    className="font-sans text-sm font-medium bg-forest text-cream px-5 py-2.5 rounded-xl flex items-center gap-2 hover:bg-forest-deep transition-colors"
                  >
                    <Plus className="w-4 h-4" /> New Post
                  </button>
                </div>

                {me?.role === "owner" && starterRemaining > 0 && (
                  <div className="mb-5 bg-white rounded-2xl border border-sage/20 p-5">
                    <p className="font-sans text-sm text-forest/75 leading-relaxed mb-1">
                      <strong>
                        {starterRemaining} written{" "}
                        {starterRemaining === 1 ? "post is" : "posts are"} ready to add.
                      </strong>
                    </p>
                    <p className="font-sans text-xs text-forest/45 leading-relaxed mb-4">
                      They arrive as drafts, with cover art, SEO titles and
                      descriptions already set. Read one through and publish it
                      yourself — nothing goes live from this button, and any post
                      already here is left exactly as it is.
                    </p>
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        onClick={importStarterPosts}
                        disabled={importing}
                        className="font-sans text-sm font-medium bg-clay text-white px-5 py-2.5 rounded-xl flex items-center gap-2 hover:bg-clay-light transition-colors disabled:opacity-60"
                      >
                        {importing ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Download className="w-4 h-4" />
                        )}
                        Add them as drafts
                      </button>
                      {importMessage && (
                        <span className="font-sans text-xs text-forest/60">
                          {importMessage}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {me?.role === "owner" && (starterDiffering.length > 0 || replaceMessage) && (
                  <div className="mb-5 bg-white rounded-2xl border border-sage/20 p-5">
                    {starterDiffering.length > 0 && (
                      <>
                        <p className="font-sans text-sm text-forest/75 leading-relaxed mb-1">
                          <strong>
                            {starterDiffering.length === 1
                              ? "1 post here differs"
                              : `${starterDiffering.length} posts here differ`}{" "}
                            from the version that ships with the site.
                          </strong>
                        </p>
                        <p className="font-sans text-xs text-forest/45 leading-relaxed mb-4">
                          Either the shipped text was rewritten, or the post was edited
                          here. Updating replaces the title, excerpt, text, tags and SEO
                          fields with the shipped version. The address, publish date,
                          status and cover stay as they are.
                        </p>
                        <ul className="space-y-3">
                          {starterDiffering.map((d) => (
                            <li key={d.slug} className="flex flex-wrap items-center justify-between gap-3">
                              <span className="font-sans text-sm text-forest/75">
                                {d.title}
                                <span className="text-forest/40">
                                  {" "}· /blog/{d.slug}{d.published ? " · live" : " · draft"}
                                </span>
                              </span>
                              {confirmReplace === d.slug ? (
                                <div className="basis-full bg-cream/60 border border-sage/20 rounded-xl p-4">
                                  <p className="font-sans text-xs text-forest/70 leading-relaxed mb-3">
                                    This replaces the {d.published ? "live" : "draft"} text of
                                    this post with the shipped version, and discards any edits
                                    made to its text here in the dashboard. The address, publish
                                    date and cover stay.
                                  </p>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      onClick={() => replaceStarterPost(d.slug)}
                                      disabled={replacingSlug !== null}
                                      className="font-sans text-xs font-medium bg-clay text-white px-3 py-2 rounded-lg flex items-center gap-1.5 hover:bg-clay-light transition-colors disabled:opacity-60"
                                    >
                                      {replacingSlug === d.slug && (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      )}
                                      Replace the text
                                    </button>
                                    <button
                                      onClick={() => setConfirmReplace(null)}
                                      aria-label="Cancel"
                                      className="font-sans text-xs text-forest/40 hover:text-forest px-2 py-2 rounded-lg transition-colors"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <button
                                  onClick={() => {
                                    setReplaceMessage("");
                                    setConfirmReplace(d.slug);
                                  }}
                                  className="font-sans text-xs text-forest/50 hover:text-forest flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sage/20 hover:border-sage/40 transition-colors"
                                >
                                  <Download className="w-3.5 h-3.5" /> Update to the shipped version
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                    {replaceMessage && (
                      <p className="font-sans text-xs text-forest/60 mt-3">{replaceMessage}</p>
                    )}
                  </div>
                )}

                {postError && (
                  <div className="mb-4 flex items-start gap-2 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
                    <AlertCircle className="w-4 h-4 text-red-500 mt-0.5 flex-shrink-0" />
                    <p className="font-sans text-sm text-red-700">{postError}</p>
                  </div>
                )}

                {posts.length === 0 ? (
                  <div className="text-center py-20 bg-white rounded-2xl border border-sage/15">
                    <Newspaper className="w-10 h-10 text-sage/30 mx-auto mb-3" />
                    <p className="font-sans text-sm text-forest/40">No posts yet</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {posts.map((p) => (
                      <div
                        key={p.slug}
                        className="bg-white rounded-xl border border-sage/15 px-5 py-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="font-serif text-base font-semibold text-forest truncate">
                                {p.title || "Untitled"}
                              </p>
                              <span
                                className={`font-sans text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full ${
                                  p.status === "published"
                                    ? "bg-clay/15 text-clay"
                                    : "bg-sage/20 text-forest/50"
                                }`}
                              >
                                {p.status === "published" ? "Published" : "Draft"}
                              </span>
                            </div>
                            <p className="font-sans text-xs text-forest/40 mt-0.5">
                              /blog/{p.slug}
                              &nbsp;·&nbsp;updated{" "}
                              {new Date(p.updatedAt).toLocaleDateString("en-IN", {
                                day: "numeric",
                                month: "short",
                                year: "numeric",
                              })}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 flex-wrap">
                            {busySlug === p.slug && (
                              <Loader2 className="w-4 h-4 animate-spin text-forest/40" />
                            )}
                            <PreviewButton kind="post" slug={p.slug} />
                            <button
                              onClick={() => setSharingPost(sharingPost === p.id ? null : p.id)}
                              aria-expanded={sharingPost === p.id}
                              className="font-sans text-xs text-forest/50 hover:text-forest flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sage/20 hover:border-sage/40 transition-colors"
                            >
                              <Share2 className="w-3.5 h-3.5" /> Share
                            </button>
                            <button
                              onClick={() => togglePublish(p)}
                              disabled={busySlug === p.slug}
                              className="font-sans text-xs text-forest/50 hover:text-forest flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sage/20 hover:border-sage/40 transition-colors disabled:opacity-60"
                            >
                              {p.status === "published" ? (
                                <><EyeOff className="w-3.5 h-3.5" /> Unpublish</>
                              ) : (
                                <><Eye className="w-3.5 h-3.5" /> Publish</>
                              )}
                            </button>
                            <button
                              onClick={() => openEditor(p)}
                              className="font-sans text-xs text-forest/50 hover:text-forest flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sage/20 hover:border-sage/40 transition-colors"
                            >
                              <Pencil className="w-3.5 h-3.5" /> Edit
                            </button>
                            {confirmDelete === p.slug ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  onClick={() => deletePost(p.slug)}
                                  disabled={busySlug === p.slug}
                                  className="font-sans text-xs text-white bg-red-500 hover:bg-red-600 px-3 py-2 rounded-lg transition-colors disabled:opacity-60"
                                >
                                  Delete for good
                                </button>
                                <button
                                  onClick={() => setConfirmDelete(null)}
                                  className="font-sans text-xs text-forest/40 hover:text-forest px-2 py-2 rounded-lg transition-colors"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <button
                                onClick={() => setConfirmDelete(p.slug)}
                                className="font-sans text-xs text-red-500/70 hover:text-red-600 flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-200/60 hover:border-red-300 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" /> Delete
                              </button>
                            )}
                          </div>
                        </div>
                        {sharingPost === p.id && (
                          <div className="mt-4 pt-4 border-t border-sage/15">
                            <PreviewLinks kind="post" targetId={p.id} onSessionLost={endSession} />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === "blog" && blogView === "editor" && (
              <div>
                <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
                  <button
                    onClick={closeEditor}
                    className="font-sans text-xs text-forest/50 hover:text-forest flex items-center gap-1.5 transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" /> All posts
                  </button>
                  <div className="flex items-center gap-2">
                    {dirty && (
                      <span className="font-sans text-xs text-forest/40">Unsaved changes</span>
                    )}
                    <button
                      onClick={() => savePost()}
                      disabled={postSaving}
                      className="font-sans text-sm font-medium bg-forest text-cream px-5 py-2.5 rounded-xl flex items-center gap-2 hover:bg-forest-deep transition-colors disabled:opacity-60"
                    >
                      {postSaving ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <><Save className="w-4 h-4" /> Save Post</>
                      )}
                    </button>
                    {form.status === "draft" && (
                      <button
                        onClick={async () => {
                          setField("status", "published");
                          await savePost({ status: "published" });
                        }}
                        disabled={postSaving}
                        className="font-sans text-sm font-medium bg-clay text-white px-5 py-2.5 rounded-xl flex items-center gap-2 hover:opacity-90 transition-opacity disabled:opacity-60"
                      >
                        <Eye className="w-4 h-4" /> Publish
                      </button>
                    )}
                  </div>
                </div>

                {postError && (
                  <div className="mb-4 flex items-start gap-2 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
                    <AlertCircle className="w-4 h-4 text-red-500 mt-0.5 flex-shrink-0" />
                    <p className="font-sans text-sm text-red-700">{postError}</p>
                  </div>
                )}

                <div className="space-y-6">
                  <ContentSection title="Post">
                    <ContentField
                      label="Title"
                      value={form.title}
                      onChange={handleTitleChange}
                      error={formErrors.title}
                    />
                    <ContentField
                      label="Slug (the URL: /blog/…)"
                      value={form.slug}
                      onChange={(v) => {
                        setSlugTouched(true);
                        setField("slug", v);
                      }}
                      error={formErrors.slug}
                    />
                    <ContentField
                      label="Excerpt (left blank, the first paragraph is used)"
                      value={form.excerpt}
                      onChange={(v) => setField("excerpt", v)}
                      textarea
                    />
                    <ContentField
                      label="Content (Markdown)"
                      value={form.content}
                      onChange={(v) => setField("content", v)}
                      textarea
                      rows={22}
                      error={formErrors.content}
                    />
                    <p className="font-sans text-xs text-forest/40">
                      {wordCount.toLocaleString()} words · {form.content.length.toLocaleString()} characters ·{" "}
                      {readingMinutes(form.content)} min read
                    </p>
                  </ContentSection>

                  <ContentSection title="Cover Image">
                    <div className="flex items-center gap-3 flex-wrap">
                      <label className="font-sans text-xs text-forest/50 hover:text-forest flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sage/20 hover:border-sage/40 transition-colors cursor-pointer">
                        {uploading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        {uploading ? "Uploading…" : "Upload image"}
                        <input
                          type="file"
                          accept="image/*"
                          disabled={uploading}
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            // Resetting lets the same file be re-picked after a failed upload.
                            e.target.value = "";
                            if (file) handleUpload(file);
                          }}
                        />
                      </label>
                      {form.coverImage && (
                        <button
                          onClick={() => setField("coverImage", "")}
                          className="font-sans text-xs text-forest/40 hover:text-forest transition-colors"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    {uploadError && (
                      <p className="font-sans text-xs text-red-500">{uploadError}</p>
                    )}
                    {form.coverImage && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={form.coverImage}
                        alt={form.coverAlt || "Cover preview"}
                        className="w-full max-w-sm rounded-xl border border-sage/15 object-cover"
                      />
                    )}
                    <ContentField
                      label="Cover image URL"
                      value={form.coverImage}
                      onChange={(v) => setField("coverImage", v)}
                    />
                    <ContentField
                      label="Cover alt text (describes the image for screen readers)"
                      value={form.coverAlt}
                      onChange={(v) => setField("coverAlt", v)}
                    />
                  </ContentSection>

                  <ContentSection title="Tags & SEO">
                    <ContentField
                      label="Tags (comma-separated)"
                      value={form.tagsText}
                      onChange={(v) => setField("tagsText", v)}
                      error={formErrors.tags}
                    />
                    <ContentField
                      label="SEO title (falls back to the post title)"
                      value={form.seoTitle}
                      onChange={(v) => setField("seoTitle", v)}
                    />
                    <ContentField
                      label="SEO description"
                      value={form.seoDescription}
                      onChange={(v) => setField("seoDescription", v)}
                      textarea
                    />
                  </ContentSection>

                  <ContentSection title="Status">
                    <div className="flex gap-2">
                      {(["draft", "published"] as const).map((s) => (
                        <button
                          key={s}
                          onClick={() => setField("status", s)}
                          className={`font-sans text-sm px-5 py-2.5 rounded-xl transition-all ${
                            form.status === s
                              ? "bg-forest text-cream"
                              : "bg-cream text-forest/60 border border-sage/20 hover:bg-forest/5"
                          }`}
                        >
                          {s === "draft" ? "Draft" : "Published"}
                        </button>
                      ))}
                    </div>
                    <p className="font-sans text-xs text-forest/40">
                      Drafts stay off the public blog. Published posts appear at{" "}
                      <code className="text-forest/60">/blog/{form.slug || "your-slug"}</code>{" "}
                      right after saving.
                    </p>
                  </ContentSection>

                  <ContentSection title="Preview">
                    {form.id && editingSlug ? (
                      <>
                        <div className="flex flex-wrap items-center gap-2">
                          <PreviewButton kind="post" slug={editingSlug} />
                          <span className="font-sans text-xs text-forest/45">
                            Shows the last saved version{dirty ? " — save first to see your changes" : ""}.
                          </span>
                        </div>
                        <PreviewLinks kind="post" targetId={form.id} onSessionLost={endSession} />
                      </>
                    ) : (
                      <p className="font-sans text-xs text-forest/45">
                        Save the post once to preview it or share a link.
                      </p>
                    )}
                  </ContentSection>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ─── Calendly Integration ───────────────────────────
// A blank link keeps the scheduling step out of the intake form entirely, so
// this panel doubles as the on/off switch for the whole integration.
/**
 * The booking link, whichever provider it belongs to.
 *
 * The steps below are written for someone who has not set one of these up
 * before — the field on its own assumes she already knows what an "event link"
 * is. Which guide is shown follows the link once one is pasted, so the page
 * stops offering instructions for a provider she is not using.
 */
const SETUP_GUIDES: Record<string, { title: string; body: React.ReactNode }[]> = {
  calendly: [
    {
      title: "Make a free Calendly account",
      body: (
        <>
          Go to{" "}
          <a
            href="https://calendly.com/signup"
            target="_blank"
            rel="noopener noreferrer"
            className="text-clay underline underline-offset-2"
          >
            calendly.com/signup
          </a>
          . The free plan is enough — it allows one event type, which is all you
          need. Connect the calendar you actually keep, so it never offers a time
          you&apos;re already busy.
        </>
      ),
    },
    {
      title: "Create an event type",
      body: (
        <>
          In{" "}
          <a
            href="https://calendly.com/event_types/user/me"
            target="_blank"
            rel="noopener noreferrer"
            className="text-clay underline underline-offset-2"
          >
            Event Types
          </a>
          , add a <strong>One-on-One</strong> event. Name it something a client
          will recognise — &ldquo;Therapy Session&rdquo; — and set the length to{" "}
          <strong>50 minutes</strong> to match your sessions.
        </>
      ),
    },
    {
      title: "Set when you're available",
      body: (
        <>
          Under that event&apos;s availability, choose the hours you want to be
          bookable. Worth adding a buffer after each session and a minimum notice
          period, so nobody books you in ten minutes&apos; time.
        </>
      ),
    },
    {
      title: "Copy the link",
      body: (
        <>
          On the event, click <strong>Copy link</strong>. It looks like{" "}
          <code className="text-forest/70 break-all">
            https://calendly.com/your-name/therapy-session
          </code>
          .
        </>
      ),
    },
  ],
  calid: [
    {
      title: "Make a Cal ID account",
      body: (
        <>
          Go to{" "}
          <a
            href="https://cal.id/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-clay underline underline-offset-2"
          >
            cal.id
          </a>{" "}
          and sign up. Connect the calendar you actually keep, so it never offers
          a time you&apos;re already busy. If you already use Calendly, Cal ID can
          import your event types rather than making you rebuild them.
        </>
      ),
    },
    {
      title: "Create an event type",
      body: (
        <>
          Add a <strong>One-on-One</strong> event type. Name it something a client
          will recognise — &ldquo;Therapy Session&rdquo; — and set the length to{" "}
          <strong>50 minutes</strong> to match your sessions.
        </>
      ),
    },
    {
      title: "Set when you're available",
      body: (
        <>
          Under that event&apos;s availability, choose your bookable hours. Worth
          adding a buffer after each session and a minimum notice period, so
          nobody books you in ten minutes&apos; time.
        </>
      ),
    },
    {
      title: "Copy the link",
      body: (
        <>
          Copy the event&apos;s booking link. It looks like{" "}
          <code className="text-forest/70 break-all">
            https://cal.id/your-name/therapy-session
          </code>
          .
        </>
      ),
    },
  ],
};

function SchedulingSettings({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const trimmed = value.trim();
  const provider = providerFor(trimmed);
  const status: "off" | "valid" | "invalid" = !trimmed
    ? "off"
    : provider
      ? "valid"
      : "invalid";

  // Which guide to show. Follows the link once there is a valid one; until then
  // it is hers to pick, so the choice survives an empty field.
  const [chosen, setChosen] = useState(SCHEDULING_PROVIDERS[0].id);
  const guideId = provider?.id ?? chosen;
  const steps = SETUP_GUIDES[guideId] ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2">
        <span
          className={`w-2 h-2 rounded-full mt-1.5 flex-shrink-0 ${
            status === "valid"
              ? "bg-green-500"
              : status === "invalid"
                ? "bg-red-400"
                : "bg-sage/40"
          }`}
        />
        <span className="font-sans text-xs text-forest/60">
          {status === "valid"
            ? `Connected to ${provider!.name} — the intake form opens with an optional booking step.`
            : status === "invalid"
              ? `That isn't a link we can embed. Use ${SCHEDULING_PROVIDERS.map((p) => p.name).join(" or ")} — the step stays hidden until it's fixed.`
              : "Off — the intake form skips scheduling entirely."}
        </span>
      </div>

      <ContentField
        label={`Booking link (${SCHEDULING_PROVIDERS.map((p) => p.name).join(" or ")})`}
        value={value}
        onChange={(v) => onChange(v.trim())}
      />

      <div className="bg-cream rounded-lg p-5">
        <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
          <p className="font-sans text-xs font-semibold text-forest/70">
            {status === "valid" ? "Setting this up again?" : "Getting your link"}
          </p>
          {/* Hidden once a link is set: the answer is no longer hers to choose. */}
          {status !== "valid" && (
            <div className="flex gap-1" role="group" aria-label="Booking provider">
              {SCHEDULING_PROVIDERS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setChosen(p.id)}
                  aria-pressed={guideId === p.id}
                  className={`font-sans text-[11px] px-3 py-1.5 rounded-full border transition-colors ${
                    guideId === p.id
                      ? "bg-forest text-cream border-forest"
                      : "border-sage/30 text-forest/60"
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}
        </div>

        <ol className="space-y-3">
          {[
            ...steps,
            {
              title: "Paste it above and save",
              body: (
                <>
                  Paste it into the box above and press <strong>Save Changes</strong>.
                  The dot turns green and a preview appears below — that preview is
                  exactly what people will see.
                </>
              ),
            },
          ].map((step, i) => (
            <li key={step.title} className="flex gap-3">
              <span className="font-sans text-[10px] font-semibold text-clay bg-clay/10 rounded-full w-5 h-5 flex items-center justify-center flex-shrink-0 mt-0.5">
                {i + 1}
              </span>
              <div>
                <p className="font-sans text-[11px] font-medium text-forest/70">
                  {step.title}
                </p>
                <p className="font-sans text-[11px] text-forest/50 leading-relaxed mt-0.5">
                  {step.body}
                </p>
              </div>
            </li>
          ))}
        </ol>

        <div className="border-t border-sage/20 mt-4 pt-3 space-y-1.5">
          <p className="font-sans text-[11px] text-forest/50 leading-relaxed">
            Booking is never required — people can skip it and still submit the
            form. When someone does book, their confirmation email says so and
            their submission is tagged <strong>Slot booked</strong>.
          </p>
          <p className="font-sans text-[11px] text-forest/50 leading-relaxed">
            If the booking page doesn&apos;t tell us it&apos;s done, there&apos;s an
            <strong> I&apos;ve already booked a slot</strong> link under the
            calendar, so a booking always counts either way.
          </p>
          <p className="font-sans text-[11px] text-forest/50 leading-relaxed">
            To turn scheduling off, clear the box above and save. The step
            disappears from the form entirely.
          </p>
        </div>
      </div>

      {status === "valid" && (
        <div className="rounded-xl overflow-hidden border border-sage/20 bg-white">
          <p className="font-sans text-[10px] text-forest/40 uppercase tracking-wider px-4 pt-3 pb-2">
            Preview
          </p>
          <iframe
            src={trimmed}
            title={`${provider!.name} preview`}
            className="w-full h-[360px] border-0"
          />
        </div>
      )}
    </div>
  );
}

// ─── Helper Components ──────────────────────────────
/**
 * Changing a rate in the field above fixes the list and nothing else.
 *
 * The same figure is written into the services card, the FAQ answer and the
 * body of published posts, and each of those is stored copy — editing one and
 * forgetting the others is how the site ends up quoting two prices at once.
 * This finds every one of them.
 *
 * It previews before it writes, because the thing it edits is already public.
 */
/**
 * The fields hold digits, and the ₹ is printed beside them.
 *
 * Requiring the symbol to be typed meant the button stayed disabled for anyone
 * entering 500 on a phone, where ₹ is two keyboard layers down — which looked
 * like the feature was broken rather than like the field was fussy. Anything
 * pasted in is reduced to its digits, so ₹500 works too.
 */
const digitsOnly = (v: string) => v.replace(/\D/g, "").slice(0, 6);
const isAmount = (v: string) => /^\d{2,6}$/.test(v);

/**
 * One row per rate, rather than one textarea for all of them.
 *
 * The textarea made a rate a line of free text, so a missed newline silently
 * produced a single rate reading "₹500 (Student)  ₹600" — and every digit in
 * it was being read as one number, which had the intake form advertising a
 * sliding scale ending at ₹500600. A row cannot hold two rates, so that shape
 * is now unreachable; where it already exists, the row offers to split it.
 *
 * The amount is digits with the ₹ printed beside it, for the same reason as the
 * repricing field: ₹ is two keyboard layers down on a phone.
 */
function RatesEditor({
  rates,
  onChange,
}: {
  rates: string[];
  onChange: (rates: string[]) => void;
}) {
  const replace = (i: number, value: string) => {
    const next = [...rates];
    next[i] = value;
    onChange(next);
  };
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= rates.length) return;
    const next = [...rates];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    <div>
      <p className="font-sans text-xs font-medium text-forest/50 uppercase tracking-wider mb-1.5">
        Session rates
      </p>
      <p className="font-sans text-xs text-forest/40 mb-3">
        No student rate is offered by default. Labelling a row{" "}
        <strong>Student</strong> marks it concessional and adds a confirmation
        step to the intake form.
      </p>

      <ul className="space-y-2 mb-3">
        {rates.map((rate, i) => {
          const { amount, label, extras } = parseRate(rate);
          return (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <span
                  aria-hidden="true"
                  className="absolute left-3 top-1/2 -translate-y-1/2 font-sans text-sm text-forest/40 pointer-events-none"
                >
                  ₹
                </span>
                <input
                  value={amount ?? ""}
                  onChange={(e) => replace(i, formatRate(e.target.value, label))}
                  inputMode="numeric"
                  aria-label={`Rate ${i + 1} amount`}
                  className="w-24 pl-7 pr-2 py-2 rounded-lg border border-sage/25 font-sans text-sm"
                />
              </div>
              <input
                value={label}
                onChange={(e) => replace(i, formatRate(amount ?? "", e.target.value))}
                placeholder="label (optional)"
                aria-label={`Rate ${i + 1} label`}
                className="flex-1 min-w-[9rem] px-3 py-2 rounded-lg border border-sage/25 font-sans text-sm"
              />
              {isStudentRate(rate) && (
                <span className="font-sans text-[10px] uppercase tracking-wider text-clay bg-clay/10 rounded-full px-2 py-1">
                  concessional
                </span>
              )}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  aria-label={`Move rate ${i + 1} up`}
                  className="px-2 py-2 rounded-lg text-forest/40 hover:text-forest disabled:opacity-25"
                >
                  <ChevronUp className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => move(i, 1)}
                  disabled={i === rates.length - 1}
                  aria-label={`Move rate ${i + 1} down`}
                  className="px-2 py-2 rounded-lg text-forest/40 hover:text-forest disabled:opacity-25"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onChange(rates.filter((_, j) => j !== i))}
                  aria-label={`Remove rate ${i + 1}`}
                  className="px-2 py-2 rounded-lg text-forest/40 hover:text-red-500"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              {extras.length > 0 && (
                <div className="basis-full flex flex-wrap items-center gap-2 pl-1">
                  <p className="font-sans text-[11px] text-red-600">
                    This row holds {extras.length + 1} rates.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const next = [...rates];
                      next.splice(i, 1, ...splitRate(rate));
                      onChange(next);
                    }}
                    className="font-sans text-[11px] font-medium px-3 py-1.5 rounded-lg border border-sage/30 text-forest"
                  >
                    Split into separate rates
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <button
        type="button"
        onClick={() => onChange([...rates, ""])}
        className="font-sans text-xs text-forest/60 hover:text-forest flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sage/25 hover:border-sage/50 transition-colors"
      >
        <Plus className="w-3.5 h-3.5" /> Add a rate
      </button>

      <p className="font-sans text-xs text-forest/40 mt-3">
        Shown on the site as <strong>{priceRangeOf(rates) || "—"}</strong>.
      </p>

      {/*
        The reason the rates list is the only place a price is typed: anywhere
        else that needs one writes a token, and the figure is filled in when the
        page renders. Changing a rate here changes it everywhere at once.
      */}
      <div className="bg-cream rounded-lg p-4 mt-4">
        <p className="font-sans text-[11px] font-semibold text-forest/70 mb-2">
          Write these in any text on the site, or in a post
        </p>
        <ul className="space-y-1.5">
          {TOKENS.map((t) => (
            <li key={t.token} className="flex flex-wrap items-baseline gap-2">
              <code className="font-sans text-[11px] text-clay bg-clay/10 rounded px-1.5 py-0.5">
                {t.token}
              </code>
              <span className="font-sans text-[11px] text-forest/50">
                {t.describes}
                {fillTokens(t.token, rateValues(rates)) !== t.token && (
                  <>
                    {" — now "}
                    <strong className="text-forest/70">
                      {fillTokens(t.token, rateValues(rates))}
                    </strong>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
        <p className="font-sans text-[11px] text-forest/40 leading-relaxed mt-3">
          A token with nothing behind it stays visible as written rather than
          rendering blank, so a typo is something you can see.
        </p>
      </div>
    </div>
  );
}

/** A rupee amount: the symbol is printed, the field takes digits. */
function AmountField({
  value,
  onChange,
  placeholder,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  label: string;
}) {
  return (
    <div className="relative">
      <span
        className="absolute left-3 top-1/2 -translate-y-1/2 font-sans text-sm text-forest/40 pointer-events-none"
        aria-hidden="true"
      >
        ₹
      </span>
      <input
        value={value}
        onChange={(e) => onChange(digitsOnly(e.target.value))}
        // A numeric keypad on a phone, and no spinner arrows eating the width.
        inputMode="numeric"
        placeholder={placeholder}
        aria-label={label}
        className="w-28 pl-7 pr-3 py-2 rounded-lg border border-sage/25 font-sans text-sm"
      />
    </div>
  );
}

/**
 * Copy that quotes a price the scale no longer has.
 *
 * Stored copy shadows the codebase: correcting a rate here does not touch a
 * sentence that was saved with the old figure typed into it, and nothing said
 * so. The live site ran for days with the scale starting at ₹500 and the FAQ
 * two sections below it explaining the ₹600 student rate.
 *
 * Silent when everything agrees — a warning that shows up on correct copy is
 * one people learn to scroll past.
 */
function PriceDrift({
  content,
  posts = [],
  onFix,
}: {
  content: unknown;
  posts?: BlogPost[];
  onFix: (path: string, value: string) => void;
}) {
  const scale = ((content as any)?.slidingScale as string[]) || [];
  const grouped = useMemo(
    () => groupFindings(auditPrices(content, scale)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [content]
  );

  /*
    Published posts quote the scale too, and the ones written before tokens
    existed quote it as a literal — correct until a rate moves, then wrong in
    seven places at once with nothing on the page to say so.
  */
  const stalePosts = useMemo(
    () => auditPosts(posts as unknown as Record<string, unknown>[], scale),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [posts, content]
  );

  if (grouped.length === 0 && stalePosts.length === 0) return null;

  return (
    <div className="rounded-xl border border-amber-300/70 bg-amber-50/60 p-4 space-y-3">
      {grouped.length > 0 && (
        <p className="font-sans text-sm font-medium text-amber-900">
          {grouped.length === 1
            ? "One piece of copy quotes a price that is not on the scale"
            : `${grouped.length} pieces of copy quote a price that is not on the scale`}
        </p>
      )}
      {grouped.map(({ path, text, problems }) => {
        const segments = parsePath(path);
        const builtIn = segments ? valueAtPath(defaultContent, segments) : undefined;
        return (
          <div key={path} className="space-y-1.5">
            <p className="font-sans text-xs text-amber-900/80">
              <code className="font-mono">{path}</code> {problems.join("; ")}
            </p>
            <p className="font-sans text-xs text-forest/70 bg-white/70 rounded-lg px-3 py-2">
              {text}
            </p>
            {typeof builtIn === "string" && builtIn !== text && (
              <button
                type="button"
                onClick={() => onFix(path, builtIn)}
                className="font-sans text-xs text-forest/80 hover:text-forest px-3 py-1.5 rounded-lg border border-sage/40 hover:border-sage/70 transition-colors"
              >
                Use the built-in wording
              </button>
            )}
          </div>
        );
      })}
      {grouped.length > 0 && (
        <p className="font-sans text-[11px] text-amber-900/70">
          The built-in wording references the rates list instead of naming a
          figure, so it cannot go stale again. Changes still need saving.
        </p>
      )}

      {stalePosts.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <p className="font-sans text-sm font-medium text-amber-900">
            {stalePosts.length === 1
              ? "One post quotes a price that is not on the scale"
              : `${stalePosts.length} posts quote a price that is not on the scale`}
          </p>
          {stalePosts.map((post) => (
            <p key={post.slug} className="font-sans text-xs text-amber-900/80">
              <code className="font-mono">{post.slug}</code>{" "}
              {post.problems.join("; ")}
            </p>
          ))}
          <p className="font-sans text-[11px] text-amber-900/70">
            Change a rate everywhere, below, rewrites published posts in the same
            pass — preview it first.
          </p>
        </div>
      )}
    </div>
  );
}

interface Helpline {
  name: string;
  number: string;
  note: string;
}

/**
 * The helplines on the crisis card.
 *
 * A row at a time, like the rates, and for the same reason: a textarea lets two
 * entries run together invisibly. Here that would mean a number nobody can dial.
 *
 * A row with a name and no number, or the reverse, is refused rather than saved
 * — half a helpline reads as help that exists and cannot be reached, which is
 * worse on this card than one fewer number.
 */
function HelplinesEditor({
  helplines,
  onChange,
}: {
  helplines: Helpline[];
  onChange: (next: Helpline[]) => void;
}) {
  const update = (i: number, patch: Partial<Helpline>) =>
    onChange(helplines.map((line, n) => (n === i ? { ...line, ...patch } : line)));

  const half = helplines.some(
    (line) => Boolean(line.name?.trim()) !== Boolean(line.number?.trim())
  );

  return (
    <div className="space-y-3">
      <p className="font-sans text-xs text-forest/50">
        Shown as tappable numbers. Leave the list empty and the built-in numbers
        are shown instead — this card never renders without help on it.
      </p>

      {helplines.map((line, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <input
            value={line.name || ""}
            onChange={(e) => update(i, { name: e.target.value })}
            placeholder="iCall"
            aria-label={`Helpline ${i + 1} name`}
            className="flex-1 min-w-[10rem] px-3 py-2 rounded-lg border border-sage/25 font-sans text-sm"
          />
          <input
            value={line.number || ""}
            onChange={(e) => update(i, { number: e.target.value })}
            // Not restricted to digits: +91 9999 666 555 is how a person reads it
            // back, and the tel: link strips the rest.
            inputMode="tel"
            placeholder="9152987821"
            aria-label={`Helpline ${i + 1} number`}
            className="w-44 px-3 py-2 rounded-lg border border-sage/25 font-sans text-sm"
          />
          <input
            value={line.note || ""}
            onChange={(e) => update(i, { note: e.target.value })}
            placeholder="24/7"
            aria-label={`Helpline ${i + 1} note`}
            className="w-24 px-3 py-2 rounded-lg border border-sage/25 font-sans text-sm"
          />
          <button
            type="button"
            onClick={() => onChange(helplines.filter((_, n) => n !== i))}
            aria-label={`Remove helpline ${i + 1}`}
            className="text-forest/40 hover:text-red-600 p-2 rounded-lg hover:bg-red-50 transition-colors"
          >
            ✕
          </button>
        </div>
      ))}

      {half && (
        <p className="font-sans text-[11px] text-red-600">
          Every helpline needs both a name and a number. A row with one of them
          reads as help that exists and cannot be reached.
        </p>
      )}

      {helplines.length < 8 && (
        <button
          type="button"
          onClick={() => onChange([...helplines, { name: "", number: "", note: "" }])}
          className="font-sans text-xs text-forest/70 hover:text-forest px-3 py-2 rounded-lg border border-sage/40 hover:border-sage/70 transition-colors"
        >
          Add a helpline
        </button>
      )}
    </div>
  );
}

/**
 * What the rupee prices read as for someone abroad.
 *
 * There is no rate feed — none is reachable from here — so the practice sets
 * these. A currency with no rate is quoted in rupees, which is never wrong,
 * only less helpful to someone deciding whether they can afford a session.
 *
 * The rupee amount is always what is charged. These change what a visitor
 * reads, never what the invoice says.
 */
function CurrencyRates() {
  const [rates, setRates] = useState<StoredRate[]>([]);
  const [currency, setCurrency] = useState("");
  const [perRupee, setPerRupee] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch("/api/admin/rates");
      if (!res.ok) {
        setError(await errorMessage(res, "Could not load rates"));
        return;
      }
      const body = (await res.json()) as { rates?: StoredRate[] };
      setRates(Array.isArray(body.rates) ? body.rates : []);
      setError("");
    } catch {
      setError("Connection error — rates could not be loaded.");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch("/api/admin/rates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currency, perRupee }),
      });
      if (!res.ok) {
        setError(await errorMessage(res, "Could not save that rate"));
        return;
      }
      const body = (await res.json()) as { rates?: StoredRate[] };
      setRates(Array.isArray(body.rates) ? body.rates : []);
      setCurrency("");
      setPerRupee("");
    } catch {
      setError("Connection error — nothing was saved.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (code: string) => {
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch(
        `/api/admin/rates?currency=${encodeURIComponent(code)}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        setError(await errorMessage(res, "Could not remove that rate"));
        return;
      }
      const body = (await res.json()) as { rates?: StoredRate[] };
      setRates(Array.isArray(body.rates) ? body.rates : []);
    } catch {
      setError("Connection error — nothing was removed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="font-sans text-xs text-forest/45 max-w-2xl leading-relaxed">
        Someone visiting from abroad sees your rupee prices converted into their
        own currency, marked as approximate. Sessions are still billed in
        rupees — this only changes what the figure reads as. A currency with no
        rate here stays in rupees.
      </p>

      {error && <p className="font-sans text-xs text-red-500">{error}</p>}

      {loaded && rates.length === 0 && !error && (
        <p className="font-sans text-xs text-forest/40">
          No rates set — every visitor sees rupees.
        </p>
      )}

      <div className="space-y-2">
        {rates.map((r) => {
          const age = rateAgeDays(r) ?? 0;
          const stale = !rateIsFresh(r);
          const ageing = !stale && age > MAX_MANUAL_RATE_AGE_DAYS * 0.75;
          return (
            <div
              key={r.currency}
              className="flex items-center gap-3 flex-wrap bg-white border border-sage/20 rounded-xl px-4 py-3"
            >
              <span className="font-sans text-sm font-medium text-forest w-14">
                {r.currency}
              </span>
              <span className="font-sans text-sm text-forest/70">
                ₹1 = {r.perRupee} {r.currency}
              </span>
              <span
                className={`font-sans text-xs ${
                  stale
                    ? "text-red-500"
                    : ageing
                      ? "text-amber-600"
                      : "text-forest/40"
                }`}
              >
                {stale
                  ? "Too old to use — visitors see rupees. Set it again."
                  : `set ${Math.round(age)} day${Math.round(age) === 1 ? "" : "s"} ago`}
              </span>
              <button
                onClick={() => void remove(r.currency)}
                disabled={busy}
                className="ml-auto font-sans text-xs text-forest/40 hover:text-red-500 transition-colors disabled:opacity-60"
              >
                Remove
              </button>
            </div>
          );
        })}
      </div>

      <div className="flex items-end gap-3 flex-wrap">
        <label className="flex flex-col gap-1">
          <span className="font-sans text-xs text-forest/50">Currency</span>
          <input
            value={currency}
            onChange={(e) => setCurrency(e.target.value.toUpperCase())}
            placeholder="USD"
            maxLength={3}
            className="w-24 font-sans text-sm border border-sage/25 rounded-lg px-3 py-2"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-sans text-xs text-forest/50">
            What ₹1 buys
          </span>
          <input
            value={perRupee}
            onChange={(e) => setPerRupee(e.target.value)}
            placeholder="0.0115"
            inputMode="decimal"
            className="w-36 font-sans text-sm border border-sage/25 rounded-lg px-3 py-2"
          />
        </label>
        <button
          onClick={() => void save()}
          disabled={busy || !currency.trim() || !perRupee.trim()}
          className="font-sans text-sm font-medium bg-forest text-cream px-4 py-2 rounded-xl hover:bg-forest-deep transition-colors disabled:opacity-60"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save rate"}
        </button>
      </div>
    </div>
  );
}

function RepriceEverywhere() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [preview, setPreview] = useState<RepriceResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const valid = isAmount(from) && isAmount(to) && from !== to;
  const hint =
    !from || !to
      ? ""
      : from === to
        ? "Both amounts are the same."
        : valid
          ? ""
          : "Enter whole amounts, e.g. 800 and 900.";

  const run = async (dryRun: boolean) => {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/admin/content/reprice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: `₹${from}`, to: `₹${to}`, dryRun }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(data.error ?? "Could not do that.");
        setPreview(null);
        return;
      }

      if (dryRun) {
        setPreview(data);
        if (!data.edits) setMessage(`Nothing on the site says ₹${from}.`);
        return;
      }

      setPreview(null);
      setFrom("");
      setTo("");
      setMessage(
        data.failed?.length
          ? `Changed ${data.edits} in ${data.targets.length}. ${data.failed.length} could not be saved (ref ${data.ref}).`
          : `Changed ${data.edits} ${data.edits === 1 ? "mention" : "mentions"} across ${data.targets.length}. Live within ~60 seconds.`
      );
    } catch {
      setMessage("Connection error.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-t border-sage/15 pt-4 mt-2">
      <p className="font-sans text-xs font-medium text-forest/50 uppercase tracking-wider mb-1.5">
        Change a rate everywhere
      </p>
      <p className="font-sans text-xs text-forest/40 mb-3">
        Rewrites one amount across the rates, the services card, the FAQ and every
        post — including the ones already published.
      </p>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <AmountField
          value={from}
          onChange={(v) => {
            setFrom(v);
            setPreview(null);
          }}
          placeholder="800"
          label="Rate to replace"
        />
        <span className="font-sans text-sm text-forest/40" aria-hidden="true">
          &rarr;
        </span>
        <AmountField
          value={to}
          onChange={(v) => {
            setTo(v);
            setPreview(null);
          }}
          placeholder="600"
          label="Rate to use instead"
        />
        <button
          onClick={() => run(true)}
          disabled={!valid || busy}
          className="font-sans text-xs font-medium px-4 py-2 rounded-lg border border-sage/30 text-forest disabled:opacity-40"
        >
          {busy && !preview ? "Checking…" : "Preview"}
        </button>
      </div>

      {/*
        A greyed-out button with no explanation reads as broken rather than as
        waiting for something, so say what it is waiting for.
      */}
      {hint && <p className="font-sans text-xs text-forest/40 mb-3">{hint}</p>}

      {preview && preview.edits > 0 && (
        <div className="bg-cream/60 border border-sage/20 rounded-xl p-4 mb-3">
          <p className="font-sans text-sm text-forest mb-2">
            {preview.edits} {preview.edits === 1 ? "mention" : "mentions"} in{" "}
            {preview.targets.length}{" "}
            {preview.targets.length === 1 ? "place" : "places"}:
          </p>
          <ul className="space-y-1 mb-3 max-h-48 overflow-y-auto">
            {preview.targets.map((t) => (
              <li key={t.label} className="font-sans text-xs text-forest/60">
                <span className="font-medium text-forest/80">{t.label}</span> &middot;{" "}
                {t.changes.length} {t.changes.length === 1 ? "change" : "changes"}
              </li>
            ))}
          </ul>
          <button
            onClick={() => run(false)}
            disabled={busy}
            className="font-sans text-xs font-medium px-4 py-2 rounded-lg bg-forest text-cream disabled:opacity-40"
          >
            {busy ? "Applying…" : `Change all to ${preview.to}`}
          </button>
        </div>
      )}

      {message && <p className="font-sans text-xs text-forest/60">{message}</p>}
    </div>
  );
}

interface RepriceResult {
  from: string;
  to: string;
  dryRun: boolean;
  edits: number;
  failed: string[];
  ref?: string;
  targets: { label: string; changes: unknown[]; saved: boolean }[];
}


/**
 * Which countries are quoted in their own money.
 *
 * Every preview on this page comes from the server, which produces it with the
 * same call the public endpoint makes. Nothing here recomputes a price in the
 * browser: a preview that agreed with the page but not with the site would be
 * worse than no preview, because it would be trusted.
 */
function CountryPricing() {
  const [countries, setCountries] = useState<CountryPreview[]>([]);
  const [masterSwitch, setMasterSwitch] = useState(true);
  const [commonMarkup, setCommonMarkup] = useState("");
  const [savedMarkup, setSavedMarkup] = useState("");
  const [adding, setAdding] = useState("");
  const [open, setOpen] = useState("");
  const [drafts, setDrafts] = useState<Record<string, DraftRule>>({});
  const [busy, setBusy] = useState(false);
  const [refreshed, setRefreshed] = useState("");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);

  /*
    Country names come from the browser rather than a table shipped with the
    site. Intl knows them in the reader's own language and cannot fall out of
    step with the country map, which is the only list that decides anything.
  */
  const nameOf = useMemo(() => {
    let display: Intl.DisplayNames | null = null;
    try {
      display = new Intl.DisplayNames(undefined, { type: "region" });
    } catch {
      // Ancient browser: the code alone is still unambiguous.
    }
    return (code: string) => {
      try {
        return display?.of(code) ?? code;
      } catch {
        return code;
      }
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch("/api/admin/countries");
      if (!res.ok) {
        setError(await errorMessage(res, "Could not load countries"));
        return;
      }
      const body = (await res.json()) as {
        countries?: CountryPreview[];
        localCurrencyEnabled?: boolean;
        defaultMarkupPercent?: number;
      };
      setCountries(Array.isArray(body.countries) ? body.countries : []);
      setMasterSwitch(body.localCurrencyEnabled !== false);
      const markup = String(body.defaultMarkupPercent || "");
      setCommonMarkup(markup);
      setSavedMarkup(markup);
      setError("");
    } catch {
      setError("Connection error — countries could not be loaded.");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const draftFor = (preview: CountryPreview): DraftRule =>
    drafts[preview.country] ?? {
      enabled: preview.enabled,
      // Null is an empty box, and 0 is a nought someone typed. String()
      // alone would blur the two into "".
      markupPercent:
        preview.markupPercent === null ? "" : String(preview.markupPercent),
      overrideScale: (preview.overrideScale ?? []).join("\n"),
    };

  const editDraft = (country: string, patch: Partial<DraftRule>) => {
    setDrafts((current) => ({
      ...current,
      [country]: { ...(current[country] ?? EMPTY_DRAFT), ...patch },
    }));
  };

  const save = async (country: string, draft: DraftRule) => {
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch("/api/admin/countries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          country,
          enabled: draft.enabled,
          // Empty stays empty: it is how someone says "take the common
          // markup", which is not the same as typing a nought.
          markupPercent:
            draft.markupPercent.trim() === ""
              ? null
              : Number(draft.markupPercent),
          // One rate per line is how the sliding scale is edited above, so it
          // is how this is edited too.
          overrideScale: draft.overrideScale
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean),
        }),
      });
      if (!res.ok) {
        setError(await errorMessage(res, "Could not save that country"));
        return;
      }
      // Reloaded rather than patched in: the preview must come from the
      // server, because the server is what a visitor will be served by.
      setDrafts((current) => {
        const next = { ...current };
        delete next[country];
        return next;
      });
      await load();
    } catch {
      setError("Connection error — nothing was saved.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (country: string) => {
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch(
        `/api/admin/countries?country=${encodeURIComponent(country)}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        setError(await errorMessage(res, "Could not remove that country"));
        return;
      }
      await load();
    } catch {
      setError("Connection error — nothing was removed.");
    } finally {
      setBusy(false);
    }
  };

  const saveCommonMarkup = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch("/api/admin/countries", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ defaultMarkupPercent: Number(commonMarkup || 0) }),
      });
      if (!res.ok) {
        setError(await errorMessage(res, "Could not save that markup"));
        return;
      }
      // Reloaded rather than patched in: changing this repriced every country
      // that had not set its own, and the previews have to show that.
      await load();
    } catch {
      setError("Connection error — nothing was saved.");
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    setBusy(true);
    setError("");
    setRefreshed("");
    try {
      const res = await apiFetch("/api/admin/rates/refresh", { method: "POST" });
      const body = (await res.json()) as {
        stored?: number;
        skipped?: number;
        provider?: string | null;
        message?: string;
      };
      if (!res.ok) {
        setError(await errorMessage(res, "Could not refresh rates"));
        return;
      }
      setRefreshed(
        body.message ??
          `Updated ${body.stored ?? 0} rate${body.stored === 1 ? "" : "s"} from ${
            body.provider ?? "the rate feed"
          }${body.skipped ? `, leaving ${body.skipped} set by hand alone` : ""}.`
      );
      await load();
    } catch {
      setError("Connection error — rates were not refreshed.");
    } finally {
      setBusy(false);
    }
  };

  const configured = new Set(countries.map((entry) => entry.country));
  const available = mappedCountries().filter((code) => !configured.has(code));

  return (
    <div className="space-y-4">
      <p className="font-sans text-xs text-forest/45 max-w-2xl leading-relaxed">
        Countries you turn on here are quoted in their own money, converted
        nightly from your rupee prices. Every other country sees rupees.
        Sessions are always billed in rupees — this only changes what the
        figure reads as.
      </p>

      {!masterSwitch && loaded && (
        <p className="font-sans text-xs text-amber-600 max-w-2xl leading-relaxed">
          Converted prices are switched off site-wide, so visitors currently see
          rupees everywhere regardless of what is set below. Set{" "}
          <code className="font-mono">LOCAL_CURRENCY=on</code> to turn them on.
          <br />
          {/*
            Worth saying, because the obvious reading of this message once the
            variable is set is that the setting did not work. It did: the
            variable belongs to a deployment, and the one currently serving was
            built before it existed. Without this line the message sends
            someone to set a variable they have already set.
          */}
          <span className="text-forest/45">
            Already set it? Redeploy. An environment variable is captured when a
            deployment is built, so the one running now cannot see one added
            since.
          </span>
        </p>
      )}

      {error && <p className="font-sans text-xs text-red-500">{error}</p>}
      {refreshed && <p className="font-sans text-xs text-forest/60">{refreshed}</p>}

      <div className="rounded-lg border border-forest/10 px-3 py-2.5 space-y-1.5">
        <label className="block font-sans text-xs text-forest/60">
          Markup for every country
          <span className="text-forest/35">
            {" "}
            — added to your rupee prices before converting, anywhere that has
            not set its own
          </span>
          <div className="flex items-center gap-1.5 mt-1.5">
            <input
              type="number"
              min={0}
              max={500}
              value={commonMarkup}
              placeholder="0"
              onChange={(e) => setCommonMarkup(e.target.value)}
              className="w-24 font-sans text-xs bg-cream border border-forest/15 rounded-lg px-2.5 py-1.5"
            />
            <span className="text-forest/40">%</span>
            <button
              type="button"
              disabled={busy || commonMarkup === savedMarkup}
              onClick={() => void saveCommonMarkup()}
              className="font-sans text-xs px-3 py-1.5 rounded-lg bg-forest text-cream disabled:opacity-40"
            >
              Save
            </button>
          </div>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          disabled={busy}
          aria-label="Country to add"
          className="font-sans text-xs bg-cream border border-forest/15 rounded-lg px-3 py-2 text-forest/80"
        >
          <option value="">Add a country…</option>
          {available.map((code) => (
            <option key={code} value={code}>
              {nameOf(code)} ({code})
            </option>
          ))}
        </select>

        <button
          type="button"
          disabled={busy || !adding}
          onClick={() => {
            const code = adding;
            setAdding("");
            setOpen(code);
            // Added switched off: appearing in the list is not the same as
            // deciding what it should say, and one of those is reversible
            // without anyone abroad noticing.
            void save(code, { ...EMPTY_DRAFT, enabled: false });
          }}
          className="font-sans text-xs px-3 py-2 rounded-lg bg-forest text-cream disabled:opacity-40"
        >
          Add
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => void refresh()}
          className="font-sans text-xs px-3 py-2 rounded-lg border border-forest/15 text-forest/70 disabled:opacity-40"
        >
          Refresh rates now
        </button>
      </div>

      {loaded && countries.length === 0 && !error && (
        <p className="font-sans text-xs text-forest/40">
          No country is set up yet, so everyone sees rupees.
        </p>
      )}

      <div className="space-y-2">
        {countries.map((preview) => {
          const draft = draftFor(preview);
          const dirty = drafts[preview.country] !== undefined;
          const expanded = open === preview.country;

          return (
            <div
              key={preview.country}
              className="border border-forest/10 rounded-xl overflow-hidden"
            >
              <button
                type="button"
                onClick={() => setOpen(expanded ? "" : preview.country)}
                className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-forest/[0.03]"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      preview.view.native ? "bg-forest/20" : "bg-emerald-500"
                    }`}
                  />
                  <span className="font-sans text-xs text-forest/80 truncate">
                    {nameOf(preview.country)}
                  </span>
                  <span className="font-mono text-[10px] text-forest/35 shrink-0">
                    {preview.currency}
                  </span>
                </span>
                <span className="font-sans text-[11px] text-forest/50 shrink-0">
                  {preview.view.range || "—"}
                </span>
              </button>

              {expanded && (
                <div className="px-3 pb-3 space-y-3 border-t border-forest/10 pt-3">
                  <label className="flex items-center gap-2 font-sans text-xs text-forest/70">
                    <input
                      type="checkbox"
                      checked={draft.enabled}
                      onChange={(e) =>
                        editDraft(preview.country, { enabled: e.target.checked })
                      }
                    />
                    Quote visitors here in {preview.currency}
                  </label>

                  <label className="block font-sans text-xs text-forest/60">
                    Markup for this country
                    <span className="text-forest/35">
                      {" "}
                      — leave empty to use the {commonMarkup || "0"}% above.
                      Type 0 to charge the base prices here.
                    </span>
                    <div className="flex items-center gap-1.5 mt-1">
                      <input
                        type="number"
                        min={0}
                        max={500}
                        value={draft.markupPercent}
                        placeholder={commonMarkup || "0"}
                        onChange={(e) =>
                          editDraft(preview.country, { markupPercent: e.target.value })
                        }
                        className="w-24 font-sans text-xs bg-cream border border-forest/15 rounded-lg px-2.5 py-1.5"
                      />
                      <span className="text-forest/40">%</span>
                    </div>
                  </label>

                  <label className="block font-sans text-xs text-forest/60">
                    Exact prices for this country
                    <span className="text-forest/35">
                      {" "}
                      — optional, one per line, in rupees. Used instead of the
                      markup.
                    </span>
                    <textarea
                      rows={3}
                      value={draft.overrideScale}
                      placeholder={"₹1200\n₹1400\n₹1600"}
                      onChange={(e) =>
                        editDraft(preview.country, { overrideScale: e.target.value })
                      }
                      className="mt-1 w-full font-sans text-xs bg-cream border border-forest/15 rounded-lg px-2.5 py-1.5"
                    />
                  </label>

                  <div className="rounded-lg bg-forest/[0.04] px-3 py-2.5 space-y-1">
                    <p className="font-sans text-[10px] uppercase tracking-wider text-forest/40">
                      What a visitor here sees
                    </p>
                    <p className="font-sans text-xs text-forest/80">
                      {preview.view.tiers.map((tier) => tier.display).join("  ·  ") ||
                        "—"}
                    </p>
                    {preview.reason ? (
                      <p className="font-sans text-[11px] text-forest/45">
                        {preview.reason}
                      </p>
                    ) : (
                      <p className="font-sans text-[11px] text-forest/45">
                        Converted from {preview.basis.join(", ")}
                        {preview.markup.source === "common" &&
                          ` (the ${preview.markup.percent}% set for every country)`}
                        {preview.markup.source === "country" &&
                          preview.markup.percent > 0 &&
                          ` (this country's own ${preview.markup.percent}%)`}
                        . {preview.view.note}
                      </p>
                    )}
                    {dirty && (
                      <p className="font-sans text-[11px] text-amber-600">
                        Showing what is saved — save to see your changes here.
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy || !dirty}
                      onClick={() => void save(preview.country, draft)}
                      className="font-sans text-xs px-3 py-1.5 rounded-lg bg-forest text-cream disabled:opacity-40"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void remove(preview.country)}
                      className="font-sans text-xs px-3 py-1.5 rounded-lg text-red-500/80 hover:bg-red-500/5"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ContentSection({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="bg-white rounded-xl border border-sage/15 overflow-hidden">
      <button
        onClick={() => setOpen(!open)}
        className="w-full px-5 py-4 flex items-center justify-between font-sans text-sm font-medium text-forest"
      >
        {title}
        {open ? <ChevronUp className="w-4 h-4 text-forest/30" /> : <ChevronDown className="w-4 h-4 text-forest/30" />}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ height: 0 }}
            animate={{ height: "auto" }}
            exit={{ height: 0 }}
            className="overflow-hidden"
          >
            <div className="px-5 pb-5 space-y-4">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function ContentField({
  label,
  value,
  onChange,
  textarea = false,
  rows,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  textarea?: boolean;
  rows?: number;
  error?: string;
}) {
  const Tag = textarea ? "textarea" : "input";
  // Tying the label to the control keeps the field reachable by name, for
  // screen readers and for anyone driving the dashboard by keyboard.
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div>
      <label
        htmlFor={id}
        className="font-sans text-xs font-medium text-forest/50 uppercase tracking-wider mb-1.5 block"
      >
        {label}
      </label>
      <Tag
        id={id}
        value={value || ""}
        onChange={(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(e.target.value)}
        rows={textarea ? rows ?? 4 : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={`w-full bg-cream border-2 rounded-lg px-4 py-2.5 font-sans text-sm text-forest focus:outline-none transition-colors resize-none ${
          error
            ? "border-red-300 focus:border-red-400"
            : "border-sage/15 focus:border-clay/40"
        }`}
      />
      {error && (
        <p id={errorId} className="font-sans text-xs text-red-500 mt-1">
          {error}
        </p>
      )}
    </div>
  );
}

/* ─── Previews ───────────────────────────────────
   Looking at a draft before it is live, two ways.

   "Preview" opens it under /preview for whoever is signed in here. "Share"
   makes a link anyone can open without signing in — for a supervisor or a
   friend reading it through — that stops working after a fortnight unless it
   is revoked first. The link is shown once, when it is made: the server keeps
   only a fingerprint of it, so it cannot be looked up again later. */

interface PreviewLinkRow {
  id: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string;
  createdBy: string;
  state: "active" | "expired" | "revoked";
}

function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** Where a signed-in admin previews a post or page. */
const privatePreviewPath = (kind: "page" | "post", slug: string) =>
  `/preview/${kind === "page" ? "page" : "blog"}/${encodeURIComponent(slug)}`;

function PreviewLinks({
  kind,
  targetId,
  onSessionLost,
}: {
  kind: "page" | "post";
  targetId: string;
  onSessionLost: () => void;
}) {
  const [links, setLinks] = useState<PreviewLinkRow[]>([]);
  const [defaultDays, setDefaultDays] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** The link just made. Held only in this component, and only until it closes. */
  const [fresh, setFresh] = useState<string>("");
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await apiJson<{ links: PreviewLinkRow[]; defaultDays: number }>(
        `/api/admin/previews?kind=${kind}&id=${encodeURIComponent(targetId)}`
      );
      setLinks(Array.isArray(data.links) ? data.links : []);
      setDefaultDays(Number(data.defaultDays) || null);
      setError("");
    } catch (err) {
      if (err instanceof SessionExpired) onSessionLost();
      else setError(err instanceof Error ? err.message : "Could not load links.");
    } finally {
      setLoaded(true);
    }
  }, [kind, targetId, onSessionLost]);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      const data = await apiJson<{ path: string }>("/api/admin/previews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, id: targetId }),
      });
      // The origin this dashboard is on, which is the deployment whose
      // database the link was written to.
      setFresh(`${window.location.origin}${data.path}`);
      await load();
    } catch (err) {
      if (err instanceof SessionExpired) onSessionLost();
      else setError(err instanceof Error ? err.message : "Could not make a link.");
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    setBusy(true);
    setError("");
    try {
      await apiJson(`/api/admin/previews?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      await load();
    } catch (err) {
      if (err instanceof SessionExpired) onSessionLost();
      else setError(err instanceof Error ? err.message : "Could not revoke that link.");
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fresh);
      setCopied(true);
    } catch {
      // Clipboard access can be refused; the field is selectable either way.
      setCopied(false);
    }
  };

  const active = links.filter((l) => l.state === "active");
  const inactive = links.filter((l) => l.state !== "active");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={create}
          disabled={busy}
          className="font-sans text-xs text-forest/70 hover:text-forest flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sage/25 hover:border-sage/45 transition-colors disabled:opacity-60"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
          Make a share link
        </button>
        <span className="font-sans text-xs text-forest/45">
          Anyone with the link can read this without signing in
          {defaultDays ? `, for ${defaultDays} days` : ""}. Search engines are told not to list it.
        </span>
      </div>

      {error && <p className="font-sans text-xs text-red-500">{error}</p>}

      {fresh && (
        <div className="bg-cream rounded-lg border border-clay/30 p-3 space-y-2">
          <div className="flex items-center gap-2">
            <input
              readOnly
              value={fresh}
              aria-label="Share link"
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 min-w-0 bg-white border border-sage/20 rounded-md px-3 py-2 font-mono text-xs text-forest"
            />
            <button
              onClick={copy}
              className="font-sans text-xs text-cream bg-forest hover:bg-forest-deep flex items-center gap-1.5 px-3 py-2 rounded-md transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="font-sans text-xs text-forest/55">
            Copy it now. Only a fingerprint of the link is kept, so this exact
            link can&apos;t be shown again — if it is lost, revoke it and make another.
          </p>
        </div>
      )}

      {loaded && links.length > 0 && (
        <ul className="divide-y divide-sage/10 border border-sage/15 rounded-lg bg-white">
          {[...active, ...inactive].map((l) => (
            <li key={l.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-sans text-xs text-forest/60">
                Made {formatDay(l.createdAt)}
                {l.createdBy ? ` by ${l.createdBy}` : ""}
                {" · "}
                {l.state === "active" && `works until ${formatDay(l.expiresAt)}`}
                {l.state === "expired" && `expired ${formatDay(l.expiresAt)}`}
                {l.state === "revoked" && `revoked ${formatDay(l.revokedAt)}`}
              </span>
              {l.state === "active" ? (
                <button
                  onClick={() => revoke(l.id)}
                  disabled={busy}
                  className="font-sans text-xs text-red-500/80 hover:text-red-600 flex items-center gap-1 px-2 py-1 rounded-md border border-red-200/60 hover:border-red-300 transition-colors disabled:opacity-60"
                >
                  <Ban className="w-3 h-3" /> Revoke
                </button>
              ) : (
                <span className="font-sans text-[10px] uppercase tracking-wider text-forest/35">
                  {l.state === "expired" ? "Expired" : "Revoked"}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Opens the signed-in preview in a new tab. */
function PreviewButton({ kind, slug }: { kind: "page" | "post"; slug: string }) {
  return (
    <a
      href={privatePreviewPath(kind, slug)}
      target="_blank"
      rel="noopener noreferrer"
      className="font-sans text-xs text-forest/50 hover:text-forest flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sage/20 hover:border-sage/40 transition-colors"
    >
      <ExternalLink className="w-3.5 h-3.5" /> Preview
    </a>
  );
}

/* ─── Pages ──────────────────────────────────────
   Standalone pages at /<slug> — a landing page for one kind of client, say.
   Written, previewed and published the way posts are; the list and editor
   below follow the Blog tab's, so the two read as one tool.

   The tab owns its own state rather than adding to the dashboard's, as the
   Team tab does. It reports unsaved changes upward so switching tabs can ask
   before throwing them away. */

interface PageForm {
  id?: string;
  slug: string;
  title: string;
  content: string;
  status: "draft" | "published";
  seoTitle: string;
  seoDescription: string;
}

const emptyPage = (): PageForm => ({
  slug: "",
  title: "",
  content: "",
  status: "draft",
  seoTitle: "",
  seoDescription: "",
});

const toPageForm = (page: Page): PageForm => ({
  id: page.id,
  slug: page.slug,
  title: page.title,
  content: page.content,
  status: page.status,
  seoTitle: page.seoTitle,
  seoDescription: page.seoDescription,
});

/**
 * Placeholders anywhere in a page. The server refuses to publish while there
 * are any; asking here as well just saves a round trip to be told so.
 */
/** A shipped post whose text in the blog no longer matches the shipped version. */
interface StarterDifference {
  slug: string;
  title: string;
  published: boolean;
}

const pagePlaceholders = (p: Pick<PageForm, "title" | "content" | "seoTitle" | "seoDescription">) =>
  unconfirmedPlaceholders([p.title, p.content, p.seoTitle, p.seoDescription].join("\n"));

function PagesTab({
  me,
  onSessionLost,
  onDirtyChange,
}: {
  me: AdminMe | null;
  onSessionLost: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [pages, setPages] = useState<Page[]>([]);
  const [listError, setListError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState<"list" | "editor">("list");
  const [form, setForm] = useState<PageForm>(emptyPage);
  /** Slug the page was loaded under — null while creating. Drives `previousSlug`. */
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [slugTouched, setSlugTouched] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [sharing, setSharing] = useState<string | null>(null);
  const [starterRemaining, setStarterRemaining] = useState(0);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const baselineRef = useRef("");

  const dirty = view === "editor" && JSON.stringify(form) !== baselineRef.current;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  // Leaving the tab unmounts it; whatever was unsaved is gone by then, so the
  // flag must not outlive it.
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const refreshStarterCount = useCallback(async () => {
    if (me?.role !== "owner") return;
    try {
      const res = await fetch("/api/admin/pages/import");
      if (!res.ok) return;
      const data = await res.json();
      setStarterRemaining(Number(data?.remaining) || 0);
    } catch {
      // The panel simply stays hidden.
    }
  }, [me?.role]);

  const load = useCallback(async () => {
    try {
      const data = await apiJson<Page[]>("/api/admin/pages");
      setPages(Array.isArray(data) ? data : []);
      setListError("");
    } catch (err) {
      if (err instanceof SessionExpired) onSessionLost();
      else setListError(err instanceof Error ? err.message : "Could not load pages");
    } finally {
      setLoaded(true);
    }
  }, [onSessionLost]);

  useEffect(() => {
    void load();
    void refreshStarterCount();
  }, [load, refreshStarterCount]);

  const importStarterPages = async () => {
    setImporting(true);
    setImportMessage("");
    try {
      const res = await apiFetch("/api/admin/pages/import", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setImportMessage(data.error ?? "Could not add them.");
        return;
      }
      const added = data.imported?.length ?? 0;
      const failed = data.failed?.length ?? 0;
      setImportMessage(
        failed > 0
          ? `Added ${added}. ${failed} could not be added (ref ${data.ref}).`
          : added === 0
            ? "They are all here already."
            : `Added ${added} as ${added === 1 ? "a draft" : "drafts"}. Open one to fill in what is marked "To confirm".`
      );
      await load();
      await refreshStarterCount();
    } catch (err) {
      if (err instanceof SessionExpired) onSessionLost();
      else setImportMessage("Could not reach the server.");
    } finally {
      setImporting(false);
    }
  };

  const confirmDiscard = () =>
    !dirty || window.confirm("This page has unsaved changes. Discard them?");

  const openEditor = (page?: Page) => {
    const next = page ? toPageForm(page) : emptyPage();
    baselineRef.current = JSON.stringify(next);
    setForm(next);
    setEditingSlug(page ? page.slug : null);
    setSlugTouched(Boolean(page));
    setFormErrors({});
    setError("");
    setView("editor");
  };

  const closeEditor = () => {
    if (!confirmDiscard()) return;
    setView("list");
    setError("");
  };

  const setField = <K extends keyof PageForm>(key: K, value: PageForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const handleTitleChange = (value: string) => {
    setForm((f) => ({
      ...f,
      title: value,
      // A page's URL never moves on its own once it exists.
      slug: editingSlug === null && !slugTouched ? slugify(value) : f.slug,
    }));
  };

  const placeholders = pagePlaceholders(form);

  const validate = (f: PageForm): Record<string, string> => {
    const errors: Record<string, string> = {};
    if (!f.title.trim()) errors.title = "Title is required";
    const slugProblem = pageSlugProblem(f.slug.trim());
    if (slugProblem) errors.slug = slugProblem;
    if (!f.content.trim()) errors.content = "Page content is required";
    return errors;
  };

  const sortPages = (list: Page[]) =>
    [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const save = async (override?: Partial<PageForm>) => {
    const candidate = { ...form, ...override };
    const errors = validate(candidate);
    setFormErrors(errors);
    if (Object.keys(errors).length) return false;

    setSaving(true);
    setError("");
    try {
      const res = await apiFetch("/api/admin/pages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: candidate.id,
          slug: candidate.slug.trim(),
          title: candidate.title.trim(),
          content: candidate.content,
          status: candidate.status,
          seoTitle: candidate.seoTitle,
          seoDescription: candidate.seoDescription,
          ...(editingSlug ? { previousSlug: editingSlug } : {}),
        }),
      });
      if (!res.ok) {
        setError(await errorMessage(res, "Could not save this page"));
        return false;
      }
      const { page } = (await res.json()) as { page: Page };
      setPages((prev) =>
        sortPages([page, ...prev.filter((p) => p.id !== page.id)])
      );
      const savedForm = toPageForm(page);
      baselineRef.current = JSON.stringify(savedForm);
      setForm(savedForm);
      setEditingSlug(page.slug);
      setSlugTouched(true);
      return true;
    } catch (err) {
      if (err instanceof SessionExpired) onSessionLost();
      else setError("Connection error — nothing was saved.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const togglePublish = async (page: Page) => {
    setBusySlug(page.slug);
    setError("");
    try {
      const res = await apiFetch("/api/admin/pages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...page,
          status: page.status === "published" ? "draft" : "published",
          previousSlug: page.slug,
        }),
      });
      if (!res.ok) {
        setError(await errorMessage(res, "Could not update this page"));
        return;
      }
      const { page: updated } = (await res.json()) as { page: Page };
      setPages((prev) => sortPages(prev.map((p) => (p.id === page.id ? updated : p))));
    } catch (err) {
      if (err instanceof SessionExpired) onSessionLost();
      else setError("Connection error — nothing was changed.");
    } finally {
      setBusySlug(null);
    }
  };

  const remove = async (slug: string) => {
    setBusySlug(slug);
    setError("");
    try {
      const res = await apiFetch(`/api/admin/pages?slug=${encodeURIComponent(slug)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setError(await errorMessage(res, "Could not delete this page"));
        return;
      }
      setPages((prev) => prev.filter((p) => p.slug !== slug));
      setConfirmDelete(null);
    } catch (err) {
      if (err instanceof SessionExpired) onSessionLost();
      else setError("Connection error — nothing was deleted.");
    } finally {
      setBusySlug(null);
    }
  };

  const wordCount = form.content.trim() ? form.content.trim().split(/\s+/).length : 0;

  const errorBox = error && (
    <div className="mb-4 flex items-start gap-2 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
      <AlertCircle className="w-4 h-4 text-red-500 mt-0.5 flex-shrink-0" />
      <p className="font-sans text-sm text-red-700">{error}</p>
    </div>
  );

  if (view === "editor") {
    return (
      <div>
        <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
          <button
            onClick={closeEditor}
            className="font-sans text-xs text-forest/50 hover:text-forest flex items-center gap-1.5 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> All pages
          </button>
          <div className="flex items-center gap-2">
            {dirty && (
              <span className="font-sans text-xs text-forest/40">Unsaved changes</span>
            )}
            <button
              onClick={() => save()}
              disabled={saving}
              className="font-sans text-sm font-medium bg-forest text-cream px-5 py-2.5 rounded-xl flex items-center gap-2 hover:bg-forest-deep transition-colors disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <><Save className="w-4 h-4" /> Save Page</>
              )}
            </button>
            {form.status === "draft" && (
              <button
                onClick={async () => {
                  if (await save({ status: "published" })) setField("status", "published");
                }}
                disabled={saving || placeholders.length > 0}
                title={placeholders.length > 0 ? "Replace the [To confirm: …] placeholders first" : undefined}
                className="font-sans text-sm font-medium bg-clay text-white px-5 py-2.5 rounded-xl flex items-center gap-2 hover:opacity-90 transition-opacity disabled:opacity-60"
              >
                <Eye className="w-4 h-4" /> Publish
              </button>
            )}
          </div>
        </div>

        {errorBox}

        {placeholders.length > 0 && (
          <div className="mb-4 flex items-start gap-2 bg-clay/10 border border-clay/30 rounded-xl px-4 py-3">
            <AlertCircle className="w-4 h-4 text-clay mt-0.5 flex-shrink-0" />
            <div className="font-sans text-sm text-forest/75">
              <p className="mb-1">
                {placeholders.length === 1
                  ? "One fact is still marked to confirm."
                  : `${placeholders.length} facts are still marked to confirm.`}{" "}
                The page can be saved and previewed, but not published until
                each is replaced with the real wording:
              </p>
              <ul className="list-disc pl-5 text-xs text-forest/60 space-y-0.5">
                {placeholders.map((p, i) => (
                  <li key={i}>{p.replace(/^\[To confirm:\s*/i, "").replace(/\]$/, "")}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        <div className="space-y-6">
          <ContentSection title="Page">
            <ContentField
              label="Heading (shown at the top of the page)"
              value={form.title}
              onChange={handleTitleChange}
              error={formErrors.title}
            />
            <ContentField
              label="Slug (the URL: /…)"
              value={form.slug}
              onChange={(v) => {
                setSlugTouched(true);
                setField("slug", v);
              }}
              error={formErrors.slug}
            />
            <ContentField
              label="Content (Markdown)"
              value={form.content}
              onChange={(v) => setField("content", v)}
              textarea
              rows={22}
              error={formErrors.content}
            />
            <p className="font-sans text-xs text-forest/40">
              {wordCount.toLocaleString()} words · {form.content.length.toLocaleString()} characters.
              Write <code className="text-forest/60">{"{{rate.range}}"}</code> for the fee
              scale and{" "}
              {PAGE_TOKENS.map((t) => (
                <code key={t.token} className="text-forest/60">{t.token}</code>
              ))}{" "}
              for the session length; both are filled in from Settings when the page is shown.
            </p>
          </ContentSection>

          <ContentSection title="SEO">
            <ContentField
              label="SEO title (falls back to the heading)"
              value={form.seoTitle}
              onChange={(v) => setField("seoTitle", v)}
            />
            <ContentField
              label="SEO description"
              value={form.seoDescription}
              onChange={(v) => setField("seoDescription", v)}
              textarea
            />
          </ContentSection>

          <ContentSection title="Status">
            <div className="flex gap-2">
              {(["draft", "published"] as const).map((s) => (
                <button
                  key={s}
                  onClick={() => setField("status", s)}
                  className={`font-sans text-sm px-5 py-2.5 rounded-xl transition-all ${
                    form.status === s
                      ? "bg-forest text-cream"
                      : "bg-cream text-forest/60 border border-sage/20 hover:bg-forest/5"
                  }`}
                >
                  {s === "draft" ? "Draft" : "Published"}
                </button>
              ))}
            </div>
            <p className="font-sans text-xs text-forest/40">
              Drafts answer page-not-found to visitors and stay out of the
              sitemap. Published pages appear at{" "}
              <code className="text-forest/60">/{form.slug || "your-slug"}</code>{" "}
              right after saving.
            </p>
          </ContentSection>

          <ContentSection title="Preview">
            {form.id && editingSlug ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <PreviewButton kind="page" slug={editingSlug} />
                  <span className="font-sans text-xs text-forest/45">
                    Shows the last saved version{dirty ? " — save first to see your changes" : ""}.
                  </span>
                </div>
                <PreviewLinks kind="page" targetId={form.id} onSessionLost={onSessionLost} />
              </>
            ) : (
              <p className="font-sans text-xs text-forest/45">
                Save the page once to preview it or share a link.
              </p>
            )}
          </ContentSection>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="font-serif text-xl font-semibold text-forest">Pages</h2>
          <p className="font-sans text-xs text-forest/45 mt-0.5">
            Standalone pages at their own address, such as a landing page.
          </p>
        </div>
        <button
          onClick={() => openEditor()}
          className="font-sans text-sm font-medium bg-forest text-cream px-5 py-2.5 rounded-xl flex items-center gap-2 hover:bg-forest-deep transition-colors"
        >
          <Plus className="w-4 h-4" /> New Page
        </button>
      </div>

      {listError && <SectionError message={listError} />}

      {me?.role === "owner" && starterRemaining > 0 && (
        <div className="mb-5 bg-white rounded-2xl border border-sage/20 p-5">
          <p className="font-sans text-sm text-forest/75 leading-relaxed mb-1">
            <strong>
              {starterRemaining} written{" "}
              {starterRemaining === 1 ? "page is" : "pages are"} ready to add.
            </strong>
          </p>
          <p className="font-sans text-xs text-forest/45 leading-relaxed mb-4">
            They arrive as drafts. Anything that still needs your wording is
            marked &ldquo;To confirm&rdquo;, and a page can&apos;t be published
            until those are filled in. Any page already here is left as it is.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={importStarterPages}
              disabled={importing}
              className="font-sans text-sm font-medium bg-clay text-white px-5 py-2.5 rounded-xl flex items-center gap-2 hover:bg-clay-light transition-colors disabled:opacity-60"
            >
              {importing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              Add them as drafts
            </button>
            {importMessage && (
              <span className="font-sans text-xs text-forest/60">{importMessage}</span>
            )}
          </div>
        </div>
      )}

      {errorBox}

      {!loaded ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-6 h-6 animate-spin text-forest/40" />
        </div>
      ) : pages.length === 0 ? (
        listError ? null : (
          <div className="text-center py-20 bg-white rounded-2xl border border-sage/15">
            <Files className="w-10 h-10 text-sage/30 mx-auto mb-3" />
            <p className="font-sans text-sm text-forest/40">No pages yet</p>
          </div>
        )
      ) : (
        <div className="space-y-3">
          {pages.map((p) => (
            <div key={p.id} className="bg-white rounded-xl border border-sage/15 px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-serif text-base font-semibold text-forest truncate">
                      {p.title || "Untitled"}
                    </p>
                    <span
                      className={`font-sans text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full ${
                        p.status === "published"
                          ? "bg-clay/15 text-clay"
                          : "bg-sage/20 text-forest/50"
                      }`}
                    >
                      {p.status === "published" ? "Published" : "Draft"}
                    </span>
                  </div>
                  <p className="font-sans text-xs text-forest/40 mt-0.5">
                    /{p.slug}
                    &nbsp;·&nbsp;updated {formatDay(p.updatedAt)}
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {busySlug === p.slug && (
                    <Loader2 className="w-4 h-4 animate-spin text-forest/40" />
                  )}
                  <PreviewButton kind="page" slug={p.slug} />
                  <button
                    onClick={() => setSharing(sharing === p.id ? null : p.id)}
                    aria-expanded={sharing === p.id}
                    className="font-sans text-xs text-forest/50 hover:text-forest flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sage/20 hover:border-sage/40 transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5" /> Share
                  </button>
                  <button
                    onClick={() => togglePublish(p)}
                    disabled={
                      busySlug === p.slug ||
                      (p.status === "draft" && pagePlaceholders(p).length > 0)
                    }
                    title={
                      p.status === "draft" && pagePlaceholders(p).length > 0
                        ? "Replace the [To confirm: …] placeholders first"
                        : undefined
                    }
                    className="font-sans text-xs text-forest/50 hover:text-forest flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sage/20 hover:border-sage/40 transition-colors disabled:opacity-60"
                  >
                    {p.status === "published" ? (
                      <><EyeOff className="w-3.5 h-3.5" /> Unpublish</>
                    ) : (
                      <><Eye className="w-3.5 h-3.5" /> Publish</>
                    )}
                  </button>
                  <button
                    onClick={() => openEditor(p)}
                    className="font-sans text-xs text-forest/50 hover:text-forest flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sage/20 hover:border-sage/40 transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" /> Edit
                  </button>
                  {confirmDelete === p.slug ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => remove(p.slug)}
                        disabled={busySlug === p.slug}
                        className="font-sans text-xs text-white bg-red-500 hover:bg-red-600 px-3 py-2 rounded-lg transition-colors disabled:opacity-60"
                      >
                        Delete for good
                      </button>
                      <button
                        onClick={() => setConfirmDelete(null)}
                        className="font-sans text-xs text-forest/40 hover:text-forest px-2 py-2 rounded-lg transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirmDelete(p.slug)}
                      className="font-sans text-xs text-red-500/70 hover:text-red-600 flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-200/60 hover:border-red-300 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete
                    </button>
                  )}
                </div>
              </div>
              {sharing === p.id && (
                <div className="mt-4 pt-4 border-t border-sage/15">
                  <PreviewLinks kind="page" targetId={p.id} onSessionLost={onSessionLost} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ─── Team ───────────────────────────────────────
   Who can sign in, and the two things everyone can do to their own account:
   change a password, and sign every other browser out.

   Every destructive action here is guarded on the server as well. The buttons
   below decide what to offer, not what is allowed — a disabled button is a
   courtesy, never a control. */

function TeamTab({
  me,
  onSessionLost,
}: {
  me: AdminMe | null;
  onSessionLost: () => void;
}) {
  const [users, setUsers] = useState<AdminAccount[]>([]);
  const [ready, setReady] = useState<boolean | null>(null);
  const [listError, setListError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"owner" | "member">("member");
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const [inviteNotice, setInviteNotice] = useState("");

  const load = useCallback(async () => {
    setListError("");
    try {
      const res = await fetch("/api/admin/users");
      if (res.status === 401) {
        onSessionLost();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setReady(false);
        setListError(data.error ?? "Could not load the list.");
        return;
      }
      setReady(Boolean(data.ready));
      setUsers(Array.isArray(data.users) ? data.users : []);
      if (!data.ready && data.error) setListError(data.error);
    } catch {
      setReady(false);
      setListError("Could not reach the server.");
    }
  }, [onSessionLost]);

  useEffect(() => {
    load();
  }, [load]);

  const invite = async () => {
    setInviting(true);
    setInviteError("");
    setInviteNotice("");
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: inviteName, email: inviteEmail, role: inviteRole }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setInviteError(data.ref ? `${data.error} (ref ${data.ref})` : data.error ?? "Could not send that invitation.");
        await load();
        return;
      }
      setInviteNotice(`Invitation sent to ${inviteEmail}. The link works for two days.`);
      setInviteName("");
      setInviteEmail("");
      setInviteRole("member");
      await load();
    } catch {
      setInviteError("Could not reach the server.");
    } finally {
      setInviting(false);
    }
  };

  const update = async (id: string, patch: { role?: "owner" | "member"; disabled?: boolean }) => {
    setBusyId(id);
    setListError("");
    try {
      const res = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...patch }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setListError(data.error ?? "Could not save that change.");
      await load();
    } catch {
      setListError("Could not reach the server.");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (id: string) => {
    setBusyId(id);
    setListError("");
    try {
      const res = await fetch(`/api/admin/users?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setListError(data.error ?? "Could not remove that account.");
      setConfirmRemove(null);
      await load();
    } catch {
      setListError("Could not reach the server.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-serif text-xl font-semibold text-forest mb-1">Team</h2>
        <p className="font-sans text-sm text-forest/50">
          Everyone who can sign in. Each person gets their own password and a
          six-digit code emailed to them at every sign-in.
        </p>
      </div>

      {me?.legacy && (
        <div className="bg-clay/10 border border-clay/30 rounded-2xl p-5">
          <p className="font-sans text-sm text-forest/80 leading-relaxed">
            <strong>You are signed in with the shared setup password.</strong>{" "}
            Invite yourself below to create a real account. Once you accept that
            invitation the shared password stops working, and from then on every
            sign-in needs an emailed code.
          </p>
        </div>
      )}

      {ready === false && listError && (
        <div className="bg-white rounded-2xl p-6 border border-sage/20">
          <p className="font-sans text-sm text-forest/60">{listError}</p>
        </div>
      )}

      {/* Invite */}
      <div className="bg-white rounded-2xl p-6 border border-sage/20">
        <h3 className="font-sans text-sm font-semibold text-forest mb-4 flex items-center gap-2">
          <UserPlus className="w-4 h-4" /> Invite someone
        </h3>
        <div className="grid sm:grid-cols-3 gap-3 mb-3">
          <input
            value={inviteName}
            onChange={(e) => setInviteName(e.target.value)}
            placeholder="Name"
            className="bg-cream/40 border-2 border-sage/20 rounded-xl px-4 py-3 font-sans text-sm text-forest placeholder:text-forest/30 focus:outline-none focus:border-clay/50"
          />
          <input
            type="email"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            placeholder="Email address"
            className="bg-cream/40 border-2 border-sage/20 rounded-xl px-4 py-3 font-sans text-sm text-forest placeholder:text-forest/30 focus:outline-none focus:border-clay/50"
          />
          <select
            value={inviteRole}
            onChange={(e) => setInviteRole(e.target.value as "owner" | "member")}
            className="bg-cream/40 border-2 border-sage/20 rounded-xl px-4 py-3 font-sans text-sm text-forest focus:outline-none focus:border-clay/50"
          >
            <option value="member">Member</option>
            <option value="owner">Owner</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={invite}
            disabled={inviting || !inviteName.trim() || !inviteEmail.trim()}
            className="bg-forest text-cream font-sans text-sm font-medium px-5 py-2.5 rounded-xl hover:bg-forest-deep transition-colors flex items-center gap-2 disabled:opacity-50"
          >
            {inviting ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
            Send invitation
          </button>
          {inviteNotice && (
            <span className="font-sans text-xs text-forest/60">{inviteNotice}</span>
          )}
          {inviteError && (
            <span className="font-sans text-xs text-red-500">{inviteError}</span>
          )}
        </div>
        <p className="font-sans text-xs text-forest/40 mt-3 leading-relaxed">
          An owner can invite and remove people. A member can do everything else
          — clients, sessions, content — but cannot change who has access.
        </p>
      </div>

      {/* People */}
      {ready && (
        <div className="bg-white rounded-2xl border border-sage/20 overflow-hidden">
          {users.length === 0 && (
            <p className="font-sans text-sm text-forest/50 p-6">
              No accounts yet. The invitation above creates the first one.
            </p>
          )}
          {users.map((u) => (
            <div
              key={u.id}
              className="p-5 border-b border-sage/10 last:border-0 flex flex-wrap items-center gap-3 justify-between"
            >
              <div className="min-w-0">
                <p className="font-sans text-sm text-forest font-medium truncate">
                  {u.name}
                  {me?.email && u.email === me.email && (
                    <span className="text-forest/40 font-normal"> · you</span>
                  )}
                </p>
                <p className="font-sans text-xs text-forest/50 truncate">{u.email}</p>
                <p className="font-sans text-xs text-forest/35 mt-1">
                  {!u.active && !u.disabled_at && "Invitation not accepted yet"}
                  {u.disabled_at && "Disabled"}
                  {u.active &&
                    (u.last_login_at
                      ? `Last signed in ${formatWhen(u.last_login_at)}`
                      : "Never signed in")}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={u.role}
                  disabled={busyId === u.id}
                  onChange={(e) => update(u.id, { role: e.target.value as "owner" | "member" })}
                  className="bg-cream/40 border border-sage/20 rounded-lg px-3 py-2 font-sans text-xs text-forest focus:outline-none focus:border-clay/50"
                >
                  <option value="member">Member</option>
                  <option value="owner">Owner</option>
                </select>

                <button
                  onClick={() => update(u.id, { disabled: !u.disabled_at })}
                  disabled={busyId === u.id}
                  className="font-sans text-xs text-forest/60 hover:text-forest px-3 py-2 rounded-lg hover:bg-cream/60 transition-colors disabled:opacity-40"
                >
                  {u.disabled_at ? "Enable" : "Disable"}
                </button>

                {confirmRemove === u.id ? (
                  <>
                    <button
                      onClick={() => remove(u.id)}
                      disabled={busyId === u.id}
                      className="font-sans text-xs text-red-600 hover:text-red-700 px-3 py-2 rounded-lg hover:bg-red-50 transition-colors"
                    >
                      {busyId === u.id ? "Removing…" : "Really remove"}
                    </button>
                    <button
                      onClick={() => setConfirmRemove(null)}
                      className="font-sans text-xs text-forest/40 hover:text-forest/70 px-2"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => setConfirmRemove(u.id)}
                    className="text-forest/40 hover:text-red-600 p-2 rounded-lg hover:bg-red-50 transition-colors"
                    aria-label={`Remove ${u.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
          {listError && ready && (
            <p className="font-sans text-xs text-red-500 px-5 pb-4">{listError}</p>
          )}
        </div>
      )}

      <YourAccount me={me} onSessionLost={onSessionLost} />
    </div>
  );
}

/** Password change and "sign out everywhere", for whoever is signed in. */
function YourAccount({
  me,
  onSessionLost,
}: {
  me: AdminMe | null;
  onSessionLost: () => void;
}) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revoking, setRevoking] = useState(false);

  if (me?.legacy) {
    return (
      <div className="bg-white rounded-2xl p-6 border border-sage/20">
        <h3 className="font-sans text-sm font-semibold text-forest mb-2 flex items-center gap-2">
          <KeyRound className="w-4 h-4" /> Your account
        </h3>
        <p className="font-sans text-sm text-forest/50 leading-relaxed">
          The shared setup password lives in the site&rsquo;s environment settings
          rather than in an account, so it cannot be changed from here. Invite
          yourself above to get an account of your own.
        </p>
      </div>
    );
  }

  const change = async () => {
    setError("");
    setNotice("");
    if (next !== confirm) {
      setError("The two new passwords do not match");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/admin/account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 && !data.error) {
        onSessionLost();
        return;
      }
      if (!res.ok) {
        setError(data.error ?? "Could not change your password.");
        return;
      }
      setNotice("Password changed. Every other browser has been signed out.");
      setCurrent("");
      setNext("");
      setConfirm("");
    } catch {
      setError("Could not reach the server.");
    } finally {
      setSaving(false);
    }
  };

  const signOutOthers = async () => {
    setRevoking(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/account", { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not sign the other sessions out.");
        return;
      }
      setNotice(
        data.ended === 0
          ? "You were not signed in anywhere else."
          : `Signed out of ${data.ended} other ${data.ended === 1 ? "browser" : "browsers"}.`
      );
    } catch {
      setError("Could not reach the server.");
    } finally {
      setRevoking(false);
    }
  };

  const INPUT =
    "bg-cream/40 border-2 border-sage/20 rounded-xl px-4 py-3 font-sans text-sm text-forest placeholder:text-forest/30 focus:outline-none focus:border-clay/50";

  return (
    <div className="bg-white rounded-2xl p-6 border border-sage/20">
      <h3 className="font-sans text-sm font-semibold text-forest mb-4 flex items-center gap-2">
        <KeyRound className="w-4 h-4" /> Your account
      </h3>

      <div className="grid sm:grid-cols-3 gap-3 mb-3">
        <input
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          placeholder="Current password"
          className={INPUT}
        />
        <input
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          placeholder="New password (12+)"
          className={INPUT}
        />
        <input
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          placeholder="Repeat new password"
          className={INPUT}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={change}
          disabled={saving || !current || next.length < 12}
          className="bg-forest text-cream font-sans text-sm font-medium px-5 py-2.5 rounded-xl hover:bg-forest-deep transition-colors flex items-center gap-2 disabled:opacity-50"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          Change password
        </button>
        <button
          onClick={signOutOthers}
          disabled={revoking}
          className="font-sans text-sm text-forest/60 hover:text-forest px-4 py-2.5 rounded-xl hover:bg-cream/60 transition-colors disabled:opacity-50"
        >
          {revoking ? "Signing out…" : "Sign out everywhere else"}
        </button>
        {notice && <span className="font-sans text-xs text-forest/60">{notice}</span>}
        {error && <span className="font-sans text-xs text-red-500">{error}</span>}
      </div>

      <p className="font-sans text-xs text-forest/40 mt-3 leading-relaxed">
        Changing your password ends every other session. Use &ldquo;sign out
        everywhere else&rdquo; if you have signed in on a device you no longer have.
      </p>
    </div>
  );
}
