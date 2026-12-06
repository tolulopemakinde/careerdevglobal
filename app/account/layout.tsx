import { privatePageMetadata } from "../seo-metadata";

export const metadata = privatePageMetadata("Account Access");

export default function PrivatePageMetadataLayout({ children }: { children: React.ReactNode }) {
  return children;
}
