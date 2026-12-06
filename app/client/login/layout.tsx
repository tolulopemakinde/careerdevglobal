import { privatePageMetadata } from "../../seo-metadata";

export const metadata = privatePageMetadata("Client Login");

export default function PrivatePageMetadataLayout({ children }: { children: React.ReactNode }) {
  return children;
}
