import { privatePageMetadata } from "../seo-metadata";

export const metadata = {
  ...privatePageMetadata("Password Recovery"),
  alternates: { canonical: "/forgot-password" },
};

export default function PrivatePageMetadataLayout({ children }: { children: React.ReactNode }) {
  return children;
}
