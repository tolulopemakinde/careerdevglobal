import type { Metadata } from "next";

const SITE_NAME = "CareerDev Global";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ category?: string | string[] }>;
}): Promise<Metadata> {
  const params = await searchParams;
  const requestedCategory = Array.isArray(params.category) ? params.category[0] : params.category;
  const category = requestedCategory?.trim();
  const allowedCategories = new Set(["Career Development", "Career Services"]);
  const selectedCategory = category && allowedCategories.has(category) ? category : null;
  const title = selectedCategory
    ? `Book ${selectedCategory} Services | ${SITE_NAME}`
    : `Book Career Development Services | ${SITE_NAME}`;

  return {
    title,
    description: selectedCategory
      ? `Browse ${selectedCategory.toLowerCase()} offerings from CareerDev Global coaches and choose support that fits your goals.`
      : "Browse professional career development services from CareerDev Global coaches and choose support that fits your goals.",
    alternates: { canonical: "/book-service" },
  };
}

export default function PageMetadataLayout({ children }: { children: React.ReactNode }) {
  return children;
}
