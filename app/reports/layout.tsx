import { privatePageMetadata } from "../seo-metadata";

export const metadata = privatePageMetadata("Saved Reports");

export default function PrivatePageMetadataLayout({ children }: { children: React.ReactNode }) {
  return children;
}
