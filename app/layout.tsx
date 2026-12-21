import type { Metadata, Viewport } from "next";
import { Cormorant_Garamond, DM_Sans } from "next/font/google";
import { BotIdClient } from "botid/client";
import { botIdClientMounted } from "@/lib/bot-check";
import MotionPreferences from "@/components/MotionPreferences";
import ProductAnalytics from "@/components/ProductAnalytics";
import VercelInsights from "@/components/VercelInsights";
import { PrivacyProvider } from "@/components/PrivacyLink";
import { PRIVACY_SLUG } from "@/lib/consent";
import { getCachedPublishedPages } from "@/lib/pages";
import {
  SITE_URL,
  SITE_NAME,
  SITE_ALTERNATE_NAMES,
  TITLE_SUFFIX,
  IS_PRODUCTION_SITE,
  serializeJsonLd,
  absoluteUrl,
} from "@/lib/site";
import { BRAND } from "@/lib/brand";
import { publicContent, type SiteContent } from "@/lib/content";
import { pricingFrom } from "@/lib/seo-pricing";
import { AUTHOR, AUTHOR_URL, authorPerson } from "@/lib/author";
import "./globals.css";

const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-cormorant",
  display: "swap",
});

const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
  variable: "--font-dm-sans",
  display: "swap",
});

/**
 * Content for the head, with the built-in copy as a floor.
 *
 * A storage hiccup must not take the whole site down: this runs for every route,
 * where an unhandled read failure is not one blank section but a 500 everywhere.
 *
 * Through publicContent rather than a catch of its own, because a bare catch
 * here also swallowed Next's DYNAMIC_SERVER_USAGE — and answering that with the
 * defaults is what prerendered them into the deployment, where they stayed.
 */
async function headContent(): Promise<SiteContent> {
  return publicContent();
}

export async function generateMetadata(): Promise<Metadata> {
  const price = pricingFrom(await headContent());

  return {
  metadataBase: new URL(SITE_URL),
  title: {
    // What people search for, within Google's ~60 characters; Google shows the
    // site name above the result, and the WebSite structured data carries it.
    default: "Online Therapy with an Indian Counselling Psychologist",
    template: `%s${TITLE_SUFFIX}`,
  },
  description:
    "Online therapy and academic mentoring for young adults (18–35) navigating anxiety, academic stress and self-esteem. M.Sc. Clinical Psychology.",
  keywords: [
    "counselling psychologist",
    "online therapy India",
    "online counselling",
    "academic mentoring",
    "UGC NET JRF psychology",
    "GATE psychology preparation",
    "young adults therapy",
    "CBT therapy online",
    "trauma-informed care",
    "humanistic therapy",
    "Priyanka Varma psychologist",
    "Samvriti Space",
    "anxiety therapy online",
    "student mental health",
    "psychology career guidance",
    "sliding scale therapy India",
    "affordable therapy India",
  ],
  authors: [{ name: AUTHOR.name, url: AUTHOR_URL }],
  creator: "Priyanka Varma",
  publisher: "Samvriti.Space",
  alternates: {
    canonical: "/",
    types: {
      "application/rss+xml": [
        { url: "/blog/rss.xml", title: `${SITE_NAME} — Writing` },
      ],
    },
  },
  openGraph: {
    title: "Samvriti.Space — Online Therapy & Academic Mentoring",
    description:
      `Counselling psychologist Priyanka Varma offers online therapy (${price.range}) and academic mentoring for young adults aged 18–35. M.Sc. Clinical Psychology, UGC NET-JRF & GATE Qualified.`,
    url: SITE_URL,
    siteName: SITE_NAME,
    locale: "en_IN",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Samvriti.Space — Online Therapy & Academic Mentoring",
    description:
      `Counselling psychologist for young adults 18–35. CBT, Humanistic, Trauma-Informed Care. Sessions ${price.range}. Book online.`,
  },
  robots: {
    index: IS_PRODUCTION_SITE,
    follow: IS_PRODUCTION_SITE,
    googleBot: {
      index: IS_PRODUCTION_SITE,
      follow: IS_PRODUCTION_SITE,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  };
}

/**
 * Endpoints BotID watches. Both send email to an address the caller supplies,
 * which is exactly what a spam script looks for. Next 14 predates
 * instrumentation-client.ts, so the client is mounted in <head> instead.
 *
 * It is mounted only when the server is actually enforcing BotID. The client
 * replaces window.fetch for these paths and routes it through a challenge; if
 * that challenge cannot load — blocked script, offline moment, BotID not
 * provisioned — the request never leaves the browser and the person sees a
 * generic failure with nothing in the server logs. That was observed happening.
 * While the server treats a bot verdict as advisory, the challenge buys nothing
 * and can only cost someone their submission.
 */
const botProtectedRoutes = [
  { path: "/api/intake", method: "POST" },
  { path: "/api/contact", method: "POST" },
];

// Mounted in observe as well as enforce: the classifier needs this script to
// have anything to go on, and watching it before acting on it is the point.
const botIdActive = botIdClientMounted();

export const viewport: Viewport = {
  themeColor: "#2c3a2e",
  colorScheme: "light",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const head = await headContent();
  const privacyHref = await getCachedPublishedPages()
    .then((pages) =>
      pages.some((p) => p.slug === PRIVACY_SLUG) ? `/${PRIVACY_SLUG}` : null
    )
    .catch(() => null);
  const price = pricingFrom(head);
  const sessionLength = head.sessionLength || "45–50 minutes";

  // Entities are given @ids and cross-referenced, so search engines read one
  // linked graph — the business, the person behind it, and the site — rather
  // than three unrelated islands. The FAQ mirrors the section rendered on the
  // page; markup for questions a visitor cannot see is a policy violation.
  /**
 * The Google Business Profile, as a knowledge-graph entity.
 *
 * kgmid is the stable identifier for the listing; the URL Google hands out when
 * you share a profile also carries shem, shndl, kgs and utm_source, all of which
 * identify whoever pressed share. Those are stripped here for the same reason
 * safeProfileUrl strips Instagram's ?igsh= — passing one visitor's share token
 * to every reader of the page is not something a profile link needs to do.
 *
 * This is a modest signal on its own. What actually ties the listing to this
 * site is the Website field on the profile itself pointing back here.
 */
const GOOGLE_BUSINESS_PROFILE =
  "https://www.google.com/search?kgmid=/g/11zwyw0x4j";

const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": ["ProfessionalService", "MedicalBusiness"],
        "@id": `${SITE_URL}#business`,
        name: SITE_NAME,
        description:
          "Online counselling and academic mentoring for young adults aged 18–35 by Priyanka Varma, M.Sc. Clinical Psychology.",
        url: SITE_URL,
        logo: {
          "@type": "ImageObject",
          url: absoluteUrl(BRAND.logo512),
          width: 512,
          height: 512,
        },
        image: `${SITE_URL}/priyanka.jpeg`,
        ...(price.range ? { priceRange: price.range } : {}),
        currenciesAccepted: "INR",
        alternateName: SITE_ALTERNATE_NAMES,
        // Sessions are online, for clients in India and for Indians living
        // abroad.
        areaServed: [{ "@type": "Country", name: "India" }, "Worldwide"],
        availableLanguage: ["English", "Hindi"],
        serviceType: ["Counselling Psychology", "Academic Mentoring"],
        medicalSpecialty: "Psychiatric",
        // From the content the page renders, not the shipped defaults: /about
        // describes the same Person from it, and one @id carrying two sets of
        // profiles or two addresses is a contradiction an engine has to pick
        // a side of. publicContent already falls back to the defaults.
        email: head.contact.email,
        // The wa.me link is deliberately absent: it carries the phone number
        // in the URL, and sameAs is for profiles rather than contact methods.
        sameAs: [
          head.social.instagram,
          head.social.linkedin,
          GOOGLE_BUSINESS_PROFILE,
        ].filter(Boolean),
        founder: { "@id": `${SITE_URL}#priyanka` },
        provider: { "@id": `${SITE_URL}#priyanka` },
        availableChannel: {
          "@type": "ServiceChannel",
          serviceType: "Online",
          serviceUrl: `${SITE_URL}/?intake=true`,
        },
        hasOfferCatalog: {
          "@type": "OfferCatalog",
          name: "Sessions",
          itemListElement: [
            {
              "@type": "Offer",
              name: "Therapy Session",
              description: `${sessionLength} online therapy session, sliding scale.`,
              priceSpecification: {
                "@type": "PriceSpecification",
                priceCurrency: "INR",
                ...(price.lowest !== null ? { minPrice: price.lowest } : {}),
                ...(price.highest !== null ? { maxPrice: price.highest } : {}),
              },
            },
            {
              "@type": "Offer",
              name: "Academic Mentoring Session",
              description:
                "Career and exam-strategy mentoring for psychology students.",
              ...(price.mentoring !== null
                ? {
                    priceSpecification: {
                      "@type": "PriceSpecification",
                      priceCurrency: "INR",
                      price: price.mentoring,
                    },
                  }
                : {}),
            },
          ],
        },
      },
      authorPerson(head),
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}#website`,
        name: SITE_NAME,
        alternateName: SITE_ALTERNATE_NAMES,
        url: SITE_URL,
        inLanguage: "en-IN",
        publisher: { "@id": `${SITE_URL}#business` },
      }
    ],
  };

  return (
    <html lang="en-IN" className="scroll-smooth" data-scroll-behavior="smooth">
      <head>
        {botIdActive && <BotIdClient protect={botProtectedRoutes} />}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
        />
      </head>
      <body
        className={`${cormorant.variable} ${dmSans.variable} font-sans bg-cream text-forest antialiased`}
      >
        <PrivacyProvider href={privacyHref}>
          <MotionPreferences>{children}</MotionPreferences>
        </PrivacyProvider>
        <VercelInsights />
        <ProductAnalytics />
      </body>
    </html>
  );
}
