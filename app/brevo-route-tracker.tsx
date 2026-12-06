'use client';

import { useEffect, useMemo, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { createSupabaseBrowserClient } from '../lib/supabase-browser';

declare global {
  interface Window {
    Brevo?: Array<unknown> & {
      identify?: (payload: { identifiers: { email_id: string } }) => void;
      page?: (name: string, properties: { ma_path: string; ma_url: string; ma_title: string }) => void;
    };
  }
}

/**
 * Identify authenticated CareerDev Global accounts with Brevo and track
 * subsequent Next.js client-side route changes. The initial document view is
 * recorded automatically by the Brevo SDK installed through Google Tag Manager.
 * Query strings and dynamic identifiers are deliberately excluded from paths.
 */
export default function BrevoRouteTracker() {
  const pathname = usePathname();
  const previousPath = useRef<string | null>(null);
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);

  useEffect(() => {
    let active = true;
    let lastIdentifiedEmail: string | null = null;

    const identifyAuthenticatedUser = (session: {
      user?: { email?: string | null } | null;
    } | null) => {
      const email = session?.user?.email?.trim().toLowerCase();
      if (!email) {
        lastIdentifiedEmail = null;
        return;
      }
      if (email === lastIdentifiedEmail) return;

      lastIdentifiedEmail = email;
      // Queue the call even if GTM has not loaded the SDK yet. The Brevo
      // loader processes queued commands after initialization.
      window.Brevo = window.Brevo || [];
      window.Brevo.push(() => {
        window.Brevo?.identify?.({
          identifiers: {
            email_id: email,
          },
        });
      });
    };

    supabase.auth.getSession().then(({ data }) => {
      if (active) identifyAuthenticatedUser(data.session);
    }).catch(() => {
      // Tracking must never interfere with the authenticated application.
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'SIGNED_OUT') {
        // Do not identify anonymous activity. Brevo's tracker does not expose
        // a documented client-side "unidentify" operation.
        lastIdentifiedEmail = null;
        return;
      }
      if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        identifyAuthenticatedUser(session);
      }
    });

    return () => {
      active = false;
      authListener.subscription.unsubscribe();
    };
  }, [supabase]);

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
    window.Brevo.push(() => {
      window.Brevo?.page?.(safePath, {
        ma_path: safePath,
        ma_url: window.location.origin + safePath,
        ma_title: document.title,
      });
    });
  }, [pathname]);

  return null;
}
