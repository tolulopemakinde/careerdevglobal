'use client';

import { useEffect } from 'react';
import { trackAnalyticsEvent } from '../lib/analytics';

/** Tracks only explicitly annotated links/buttons; never captures form values or personal data. */
export default function AnalyticsClickTracker() {
  useEffect(() => {
    function handleClick(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const element = target.closest<HTMLElement>('[data-analytics-event]');
      if (!element) return;

      const eventName = element.dataset.analyticsEvent;
      if (!eventName) return;

      const params: Record<string, string> = {};
      for (const [key, value] of Object.entries(element.dataset)) {
        if (key.startsWith('analyticsParam') && value) {
          const paramName = key.slice('analyticsParam'.length)
            .replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
            .replace(/^_/, '');
          params[paramName] = value;
        }
      }
      trackAnalyticsEvent(eventName, params);
    }

    document.addEventListener('click', handleClick);
    return () => document.removeEventListener('click', handleClick);
  }, []);

  return null;
}
