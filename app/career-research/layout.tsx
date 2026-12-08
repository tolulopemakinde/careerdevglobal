import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "AI Career Research | Explore Roles and Opportunities | CareerDev Global",
  description: "Research career paths, job roles, industries and organizations with CareerDev Global's AI-assisted career research workspace.",
  alternates: { canonical: "/career-research" },
};

export default function CareerResearchLayout({ children }: { children: React.ReactNode }) {
  return children;
}
