import { privatePageMetadata } from "../seo-metadata";

export const metadata = privatePageMetadata("Interview Coach");

export default function PrivatePageMetadataLayout({ children }: { children: React.ReactNode }) {
  return children;
}
