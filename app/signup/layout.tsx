import { privatePageMetadata } from "../seo-metadata";

export const metadata = privatePageMetadata("Create an Account");

export default function PrivatePageMetadataLayout({ children }: { children: React.ReactNode }) {
  return children;
}
