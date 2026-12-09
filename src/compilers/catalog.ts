import type { Language, SinkCatalogId } from "../types";

/** The Opengrep patterns of each sink of the Flow sink catalog, for each language. */
export const SINK_CATALOG: Record<Language, Record<SinkCatalogId, string[]>> = {
  js: {
    log: [
      "console.log(...)",
      "console.info(...)",
      "console.warn(...)",
      "console.error(...)",
      "console.debug(...)",
      "logger.log(...)",
      "logger.info(...)",
      "logger.warn(...)",
      "logger.error(...)",
      "logger.debug(...)",
      "log.log(...)",
      "log.info(...)",
      "log.warn(...)",
      "log.error(...)",
      "log.debug(...)",
    ],
    "http-response": [
      "res.json(...)",
      "res.send(...)",
      "reply.send(...)",
      "Response.json(...)",
      "NextResponse.json(...)",
    ],
    analytics: ["analytics.track(...)", "posthog.capture(...)", "mixpanel.track(...)"],
    "error-report": [
      "Sentry.captureException(...)",
      "Sentry.captureMessage(...)",
      "Sentry.setUser(...)",
      "Sentry.setContext(...)",
    ],
  },
  python: {
    log: [
      "logging.debug(...)",
      "logging.info(...)",
      "logging.warning(...)",
      "logging.error(...)",
      "logging.exception(...)",
      "logging.critical(...)",
      "logger.debug(...)",
      "logger.info(...)",
      "logger.warning(...)",
      "logger.error(...)",
      "logger.exception(...)",
      "logger.critical(...)",
      "print(...)",
    ],
    "http-response": ["JsonResponse(...)", "HttpResponse(...)", "JSONResponse(...)"],
    analytics: ["analytics.track(...)", "posthog.capture(...)"],
    "error-report": [
      "sentry_sdk.capture_exception(...)",
      "sentry_sdk.capture_message(...)",
      "sentry_sdk.set_user(...)",
      "sentry_sdk.set_context(...)",
    ],
  },
};
