import type { MetadataRoute } from "next";

const SITE_URL = "https://www.careerdevglobal.com";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{
      userAgent: "*",
      allow: "/",
      disallow: [
        "/admin/",
        "/staff/",
        "/account/",
        "/client-dashboard",
        "/coach-dashboard",
        "/reports/",
        "/auth/",
        "/login",
        "/signup",
        "/client/signup",
        "/coach/login",
        "/coach/signup",
      ],
    }],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
