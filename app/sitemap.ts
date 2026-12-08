import type { MetadataRoute } from "next";
import { createSupabaseServerClient } from "../lib/supabase-server";

const SITE_URL = "https://www.careerdevglobal.com";

// Only public, user-facing routes are listed. Account, sign-in, dashboard and
// coach-application routes are intentionally excluded from search indexing.
const publicRoutes: Array<{ path: string; changeFrequency: "weekly" | "monthly"; priority: number }> = [
  { path: "/", changeFrequency: "weekly", priority: 1 },
  { path: "/pricing", changeFrequency: "monthly", priority: 0.8 },
  { path: "/career-intelligence", changeFrequency: "monthly", priority: 0.8 },
  { path: "/coach-matching", changeFrequency: "monthly", priority: 0.8 },
  { path: "/career-insights", changeFrequency: "weekly", priority: 0.8 },
  { path: "/book-coaching", changeFrequency: "monthly", priority: 0.8 },
  { path: "/book-service", changeFrequency: "monthly", priority: 0.7 },
  { path: "/blog", changeFrequency: "weekly", priority: 0.9 },
  { path: "/faq", changeFrequency: "monthly", priority: 0.6 },
  { path: "/help-center", changeFrequency: "monthly", priority: 0.6 },
  { path: "/coach-agreement", changeFrequency: "monthly", priority: 0.3 },
  { path: "/privacy-policy", changeFrequency: "monthly", priority: 0.3 },
  { path: "/conditions-of-use", changeFrequency: "monthly", priority: 0.3 },
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticUrls: MetadataRoute.Sitemap = publicRoutes.map(({ path, changeFrequency, priority }) => ({
    url: `${SITE_URL}${path === "/" ? "" : path}`,
    changeFrequency,
    priority,
  }));

  let blogUrls: MetadataRoute.Sitemap = [];
  try {
    const supabase = await createSupabaseServerClient();
    const { data: posts, error } = await supabase
      .from("blog_posts")
      .select("slug, updated_at, published_at")
      .eq("status", "published");
    if (!error && posts) {
      blogUrls = posts.map((post: { slug: string; updated_at: string | null; published_at: string | null }) => ({
        url: `${SITE_URL}/blog/${encodeURIComponent(post.slug)}`,
        lastModified: post.updated_at || post.published_at || undefined,
        changeFrequency: "monthly" as const,
        priority: 0.7,
      }));
    }
  } catch {
    // Keep the public static sitemap available if the optional blog query is unavailable.
  }

  return [...staticUrls, ...blogUrls];
}
