import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "AI Career Development Agents | CareerDev Global",
  description: "Explore CareerDev Global's specialized AI agents for career discovery, professional branding, research and opportunity development, all powered by a shared Career Intelligence Profile.",
  alternates: { canonical: "/agents" },
};

export default function AgentsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
