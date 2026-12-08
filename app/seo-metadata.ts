import type { Metadata } from "next";

const SITE_URL = "https://www.careerdevglobal.com";

export const pricingMetadata: Metadata = {
  title: "Career Development Pricing | CareerDev Global",
  description: "Explore CareerDev Global plans for AI-powered career development, professional coaching and career intelligence services.",
  alternates: { canonical: "/pricing" },
};

export const careerIntelligenceMetadata: Metadata = {
  title: "Career Intelligence Platform | CareerDev Global",
  description: "Turn your career goals, skills and experience into a practical development plan with CareerDev Global's Career Intelligence Platform.",
  alternates: { canonical: "/career-intelligence" },
};

export const coachMatchingMetadata: Metadata = {
  title: "Find a Career Coach | CareerDev Global",
  description: "Find a verified career coach aligned with your goals, expertise needs and preferred coaching approach through CareerDev Global.",
  alternates: { canonical: "/coach-matching" },
};

export const careerInsightsMetadata: Metadata = {
  title: "Career Insights & Professional Growth | CareerDev Global",
  description: "Explore practical insights on career development, skills, leadership, education-to-work transitions and global career mobility.",
  alternates: { canonical: "/career-insights" },
};

export const bookServiceMetadata: Metadata = {
  title: "Book Career Development Services | CareerDev Global",
  description: "Browse professional career development services from CareerDev Global coaches and choose support that fits your goals.",
  alternates: { canonical: "/book-service" },
};

export const bookCoachingMetadata: Metadata = {
  title: "Book a Career Coach | CareerDev Global",
  description: "Browse available CareerDev Global coaches, compare their expertise and book a coaching session for your next career move.",
  alternates: { canonical: "/book-coaching" },
};

export const faqMetadata: Metadata = {
  title: "Frequently Asked Questions | CareerDev Global",
  description: "Get answers about CareerDev Global services, Career Intelligence, coaching, accounts and how to get started.",
  alternates: { canonical: "/faq" },
};

export const helpCenterMetadata: Metadata = {
  title: "Help Center | CareerDev Global",
  description: "Find guidance for using CareerDev Global, accessing your account and navigating career development and coaching services.",
  alternates: { canonical: "/help-center" },
};

export const privacyMetadata: Metadata = {
  title: "Privacy Policy | CareerDev Global",
  description: "Read how CareerDev Global handles personal information and protects privacy when you use our website and services.",
  alternates: { canonical: "/privacy-policy" },
};

export const termsMetadata: Metadata = {
  title: "Conditions of Use | CareerDev Global",
  description: "Review the conditions that apply when accessing and using CareerDev Global's website, platform and services.",
  alternates: { canonical: "/conditions-of-use" },
};

export function privatePageMetadata(title: string): Metadata {
  return {
    title: `${title} | CareerDev Global`,
    robots: {
      index: false,
      follow: true,
      googleBot: { index: false, follow: true, noimageindex: true },
    },
  };
}

type CoachDirectoryEntry = {
  coach_id?: string;
  display_name?: string | null;
  headline?: string | null;
  bio?: string | null;
};

type CoachOffering = { id?: string; title?: string | null };
type PublicCoachProfile = { offerings?: CoachOffering[] };

export async function coachProfileMetadata(
  { params, searchParams }: {
    params: Promise<{ coachId: string }>;
    searchParams: Promise<{ offering?: string | string[] }>;
  },
): Promise<Metadata> {
  const [{ coachId }, query] = await Promise.all([params, searchParams]);
  const requestedOffering = Array.isArray(query.offering) ? query.offering[0] : query.offering;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://ufmhrmzumqkjvaezrmxf.supabase.co";
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_8lIUCYbLzqp69RpZmE8ktA_56-doCVl";
  let coach: CoachDirectoryEntry | undefined;

  try {
    const response = await fetch(`${url}/rest/v1/rpc/get_public_coach_directory`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: "{}",
      cache: "no-store",
    });
    if (response.ok) {
      const entries = await response.json() as CoachDirectoryEntry[];
      coach = Array.isArray(entries) ? entries.find((entry) => entry.coach_id === coachId) : undefined;
    }
  } catch {
    // Keep a safe generic title if the public coach directory is temporarily unavailable.
  }

  const name = coach?.display_name?.trim();
  let offeringTitle: string | undefined;
  if (requestedOffering) {
    try {
      const response = await fetch(`${url}/rest/v1/rpc/get_public_coach_profile`, {
        method: "POST",
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ p_coach_id: coachId }),
        cache: "no-store",
      });
      if (response.ok) {
        const result = await response.json() as PublicCoachProfile | PublicCoachProfile[];
        const profile = Array.isArray(result) ? result[0] : result;
        offeringTitle = profile?.offerings?.find((offering) => offering.id === requestedOffering)?.title?.trim();
      }
    } catch {
      // Retain the coach-specific title if offering details are unavailable.
    }
  }
  const title = name
    ? offeringTitle
      ? `${name.slice(0, 18)} | ${offeringTitle.slice(0, 28)} | CareerDev Global`
      : `${name.slice(0, 22)} | Career Coach | CareerDev Global`
    : "Career Coach Profile | CareerDev Global";
  const description = (coach?.bio || coach?.headline ||
    "Explore a verified coach's professional background, coaching expertise and available CareerDev Global services.")
    .replace(/\\s+/g, " ")
    .slice(0, 155);

  return {
    title,
    description,
    // Only currently listed, bookable coaches are eligible for search indexing.
    // Unavailable/stale profile URLs stay crawlable but are excluded from results.
    robots: { index: Boolean(name), follow: true },
    alternates: { canonical: `${SITE_URL}/coach-profile/${encodeURIComponent(coachId)}` },
  };
}
