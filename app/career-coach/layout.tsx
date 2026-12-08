import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "AI Career Coach | Guided Career Development | CareerDev Global",
  description: "Work toward your career goals with guided coaching that uses your Career Intelligence profile to identify barriers, choose focused actions and track progress.",
  alternates: { canonical: "/career-coach" },
};

export default function CareerCoachLayout({ children }: { children: React.ReactNode }) {
  return children;
}
