import type { Express } from "express";
import { logger } from "./logger";

// We deliberately use dynamic import so esbuild leaves @sentry/node out of
// the entry chunk when SENTRY_DSN is unset. This keeps the bundle lean and
// avoids pulling the OpenTelemetry instrumentation chain at boot.

let sentryModule: typeof import("@sentry/node") | null = null;
let initialized = false;

export async function initSentry(): Promise<void> {
  const dsn = process.env["SENTRY_DSN"];
  if (!dsn) {
    logger.info("Sentry DSN not set — error reporting disabled");
    return;
  }
  try {
    const mod = await import("@sentry/node");
    mod.init({
      dsn,
      environment: process.env["NODE_ENV"] ?? "development",
      tracesSampleRate: 0.05,
      sendDefaultPii: false,
    });
    sentryModule = mod;
    initialized = true;
    logger.info("Sentry initialized");
  } catch (err) {
    logger.error({ err }, "Failed to initialize Sentry");
  }
}

export function attachSentryErrorHandler(app: Express): void {
  if (!initialized || !sentryModule) return;
  sentryModule.setupExpressErrorHandler(app);
}

export function captureSentry(err: unknown, context?: Record<string, unknown>): void {
  if (!initialized || !sentryModule) return;
  sentryModule.captureException(err, { extra: context });
}
