"use client";

declare global {
  interface Window {
    gtag?: (
      command: "event" | "config" | "js",
      targetOrName: string | Date,
      params?: Record<string, string | number | boolean | undefined>
    ) => void;
  }
}

export type SeoEventName =
  | "model_analyzed"
  | "hardware_compatibility_checked"
  | "guide_viewed"
  | "external_hf_click";

export function trackSeoEvent(
  eventName: SeoEventName,
  params?: Record<string, string | number | boolean | undefined>
): void {
  if (typeof window === "undefined" || typeof window.gtag !== "function") {
    return;
  }
  window.gtag("event", eventName, params);
}
