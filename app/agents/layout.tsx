import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "AI Career Development Agents | CareerDev Global",
  description: "Explore CareerDev Global’s AI agents for career discovery, professional branding, research and global opportunities. Build your career with greater clarity.",
  alternates: { canonical: "/agents" },
};

export default function AgentsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
