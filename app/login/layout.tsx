import { privatePageMetadata } from "../seo-metadata";

export const metadata = privatePageMetadata("Sign In");

export default function PrivatePageMetadataLayout({ children }: { children: React.ReactNode }) {
  return children;
}
