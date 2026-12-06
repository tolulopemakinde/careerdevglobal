'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

declare global {
  interface Window {
    Brevo?: unknown[][];
  }
}

/**
 * Brevo tracks the initial document view automatically. Next.js client-side
 * navigation does not reload the document, so report subsequent route changes
 * with the documented "page" command. Query strings and dynamic identifiers
 * are deliberately excluded from page metadata.
 */
export default function BrevoRouteTracker() {
  const pathname = usePathname();
  const previousPath = useRef<string | null>(null);

  useEffect(() => {
    if (!pathname) return;

    // The SDK records the initial document view itself.
    if (previousPath.current === null) {
      previousPath.current = pathname;
      return;
    }

    if (previousPath.current === pathname) return;
    previousPath.current = pathname;

    const safePath = pathname
      .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?=\/|$)/gi, '/:id')
      .replace(/\/\d{5,}(?=\/|$)/g, '/:id');

    window.Brevo = window.Brevo || [];
    window.Brevo.push([
      'page',
      safePath,
      {
        ma_path: safePath,
        ma_url: window.location.origin + safePath,
        ma_title: document.title,
      },
    ]);
  }, [pathname]);

  return null;
}
