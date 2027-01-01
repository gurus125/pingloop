import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return {
    rules: [{ userAgent: "*", allow: ["/", "/privacy", "/terms"], disallow: ["/api/", "/dashboard", "/loops", "/contacts", "/history", "/settings", "/new", "/unsubscribe", "/auth/"] }],
    sitemap: `${base}/sitemap.xml`,
  };
}
