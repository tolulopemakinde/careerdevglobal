type AnalyticsParams = Record<string, string | number | boolean | null | undefined>;

declare global {
  interface Window {
    dataLayer?: Array<Record<string, unknown>>;
  }
}

/**
 * Push a privacy-conscious event to the existing Google Tag Manager dataLayer.
 * Never pass names, email addresses, phone numbers, free text, or account IDs.
 */
export function trackAnalyticsEvent(
  event: string,
  parameters: AnalyticsParams = {},
): void {
  if (typeof window === 'undefined') return;
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({
    event,
    ...Object.fromEntries(
      Object.entries(parameters).filter(([, value]) => value !== undefined && value !== null),
    ),
  });
}
