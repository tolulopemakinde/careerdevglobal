import { privatePageMetadata } from "../seo-metadata";

export const metadata = privatePageMetadata("Password Recovery");

export default function PrivatePageMetadataLayout({ children }: { children: React.ReactNode }) {
  return children;
}
