import type { MetadataRoute } from "next";

const SITE_URL = "https://www.careerdevglobal.com";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{
      userAgent: "*",
      allow: "/",
      // These public-facing account and sign-in routes carry page-level noindex
      // metadata. They must remain crawlable so Google can read that directive.
      // Robots exclusions below are reserved for private application areas.
      disallow: [
        "/admin/",
        "/staff/",
        "/client-dashboard",
        "/coach-dashboard",
        "/reports/",
        "/auth/",
      ],
    }],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
