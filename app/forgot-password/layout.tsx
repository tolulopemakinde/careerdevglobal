import type { Metadata } from "next";
import { privatePageMetadata } from "../seo-metadata";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ account?: string | string[] }>;
}): Promise<Metadata> {
  const params = await searchParams;
  const requestedAccount = Array.isArray(params.account) ? params.account[0] : params.account;
  const account = requestedAccount === "coach" || requestedAccount === "admin" ? requestedAccount : "client";
  const label = account === "coach" ? "Coach" : account === "admin" ? "Administrator" : "Client";
  return {
    ...privatePageMetadata(`${label} Password Recovery`),
    alternates: { canonical: "/forgot-password" },
  };
}

export default function PrivatePageMetadataLayout({ children }: { children: React.ReactNode }) {
  return children;
}
