import { privatePageMetadata } from "../seo-metadata";

export const metadata = privatePageMetadata("AI Agents");

export default function PrivatePageMetadataLayout({ children }: { children: React.ReactNode }) {
  return children;
}
