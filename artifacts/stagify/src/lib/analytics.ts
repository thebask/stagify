import posthog from "posthog-js";

const KEY = import.meta.env.VITE_POSTHOG_KEY as string | undefined;
const HOST = (import.meta.env.VITE_POSTHOG_HOST as string | undefined) ?? "https://us.i.posthog.com";
const CONSENT_STORAGE_KEY = "stagify-analytics-consent";

let initialized = false;

export type ConsentState = "granted" | "denied" | "unset";

export function getConsent(): ConsentState {
  if (typeof window === "undefined") return "unset";
  const v = window.localStorage.getItem(CONSENT_STORAGE_KEY);
  if (v === "granted" || v === "denied") return v;
  return "unset";
}

export function setConsent(state: "granted" | "denied"): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(CONSENT_STORAGE_KEY, state);
  if (state === "granted") initAnalytics();
  else if (initialized) posthog.opt_out_capturing();
}

export function initAnalytics(): void {
  if (initialized) {
    posthog.opt_in_capturing();
    return;
  }
  if (!KEY || getConsent() !== "granted") return;
  posthog.init(KEY, {
    api_host: HOST,
    capture_pageview: true,
    autocapture: false,
    person_profiles: "identified_only",
    persistence: "localStorage",
  });
  initialized = true;
}

export function identifyUser(userId: string, email?: string | null): void {
  if (!initialized) return;
  posthog.identify(userId, email ? { email } : undefined);
}

export function track(event: string, properties?: Record<string, unknown>): void {
  if (!initialized) return;
  posthog.capture(event, properties);
}

export function resetAnalytics(): void {
  if (!initialized) return;
  posthog.reset();
}
