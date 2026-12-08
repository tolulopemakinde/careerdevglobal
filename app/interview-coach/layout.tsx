import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "AI Interview Coach | Mock Interview Practice | CareerDev Global",
  description: "Prepare for job interviews with role-targeted questions, evidence-focused follow-ups and practical feedback tailored to the opportunity you share.",
  alternates: { canonical: "/interview-coach" },
};

export default function InterviewCoachLayout({ children }: { children: React.ReactNode }) {
  return children;
}
