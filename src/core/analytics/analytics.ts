import {
  getAnalytics,
  logEvent,
  resetAnalyticsData,
  setAnalyticsCollectionEnabled,
  setDefaultEventParameters,
  setUserId,
} from "@react-native-firebase/analytics";
import { generateUUID } from "@/shared/utils/uuid";
import {
  ANALYTICS_SCHEMA_VERSION,
  AnalyticsEventMap,
  AnalyticsEventName,
  Outcome,
  PermissionResult,
  SanitizedValue,
  sanitizeProperty,
} from "./events";

/**
 * The single tracking wrapper. Feature code calls `track()` and never touches
 * the SDK directly, so that:
 * - every event passes the property allowlist in ./events,
 * - a tracking failure (no native module, SDK error) can never throw into a
 *   login, send or Retry handler,
 * - async work started by account A is not reported after the identity
 *   changes to B (pass `ownerId`).
 */

export type AnalyticsEnvironment = "development" | "preview" | "production";

const ENVIRONMENTS: readonly AnalyticsEnvironment[] = [
  "development",
  "preview",
  "production",
];

export function resolveEnvironment(): AnalyticsEnvironment {
  const fromEnv = process.env.EXPO_PUBLIC_APP_ENV as AnalyticsEnvironment;
  if (ENVIRONMENTS.includes(fromEnv)) return fromEnv;
  return __DEV__ ? "development" : "production";
}

const collectionEnabled = process.env.EXPO_PUBLIC_ANALYTICS_ENABLED !== "false";

let initialized = false;
let appOpenedTracked = false;
let currentUserId: string | null = null;
let currentScreen: string | null = null;

function warn(message: string, detail?: unknown) {
  if (__DEV__ && process.env.NODE_ENV !== "test") {
    console.warn(`[analytics] ${message}`, detail ?? "");
  }
}

function analytics() {
  return getAnalytics();
}

/** Call once at startup. Safe to call again. */
export function initAnalytics(): void {
  if (initialized) return;
  initialized = true;
  try {
    const instance = analytics();
    setAnalyticsCollectionEnabled(instance, collectionEnabled).catch((e) =>
      warn("setAnalyticsCollectionEnabled failed", e),
    );
    // Common context sent with every event. Firebase adds app_version,
    // platform, session id and the capture timestamp itself.
    setDefaultEventParameters(instance, {
      schema_version: ANALYTICS_SCHEMA_VERSION,
      source: "app",
      environment: resolveEnvironment(),
    }).catch((e) => warn("setDefaultEventParameters failed", e));
  } catch (e) {
    warn("init failed", e);
  }
}

export interface TrackOptions {
  /**
   * The account that started the operation. The event is dropped when the
   * analytics identity is no longer that account (logout or A→B switch).
   */
  ownerId?: string | null;
}

export function track<E extends AnalyticsEventName>(
  name: E,
  props: AnalyticsEventMap[E],
  options?: TrackOptions,
): void {
  try {
    if (!collectionEnabled) return;
    if (options?.ownerId !== undefined && options.ownerId !== currentUserId) {
      warn(`dropped ${name}: owned by a different account`);
      return;
    }

    const params: Record<string, SanitizedValue> = {};
    const dropped: string[] = [];
    Object.entries(props as Record<string, unknown>).forEach(([key, value]) => {
      if (value === undefined) return;
      const clean = sanitizeProperty(key, value);
      if (clean === undefined) dropped.push(key);
      else params[key] = clean;
    });
    if (dropped.length > 0) {
      warn(`dropped properties on ${name}`, dropped);
    }

    params.event_id = generateUUID();
    params.occurred_at = new Date().toISOString();
    if (currentScreen && params.screen_name === undefined) {
      params.screen_name = currentScreen;
    }

    logEvent(analytics(), name, params);
  } catch (e) {
    warn(`track ${name} failed`, e);
  }
}

/** Emits app_opened once per JS process (cold launch). */
export function trackAppOpened(): void {
  if (appOpenedTracked) return;
  appOpenedTracked = true;
  track("app_opened", {});
}

export function trackScreen(screenName: string): void {
  currentScreen = screenName;
  track("screen_viewed", { screen_name: screenName });
}

/** Binds subsequent events to an opaque account id. Idempotent. */
export function identify(userId: string): void {
  if (currentUserId === userId) return;
  currentUserId = userId;
  try {
    setUserId(analytics(), userId).catch((e) => warn("setUserId failed", e));
  } catch (e) {
    warn("identify failed", e);
  }
}

/**
 * Clears the identity at local logout / account switch. Track
 * logout_completed before calling this so it is attributed to the old user.
 */
export function resetIdentity(): void {
  currentUserId = null;
  try {
    const instance = analytics();
    setUserId(instance, null).catch((e) => warn("setUserId(null) failed", e));
    resetAnalyticsData(instance).catch((e) =>
      warn("resetAnalyticsData failed", e),
    );
  } catch (e) {
    warn("resetIdentity failed", e);
  }
}

export function getAnalyticsUserId(): string | null {
  return currentUserId;
}

export interface ErrorInfo {
  error_code: string;
  outcome: Outcome;
  retryable: boolean;
}

function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return /^[A-Z][A-Z0-9_]*$/.test(code) ? code : null;
}

/**
 * Maps any error to a bounded code + outcome. Never forwards the message.
 * A missing response (timeout / offline) or a 5xx means the server may still
 * have applied the request, so the outcome is `unknown`, not `rejected`.
 */
export function describeError(error: unknown): ErrorInfo {
  const e = (error ?? {}) as {
    name?: unknown;
    code?: unknown;
    statusCode?: unknown;
    status?: unknown;
  };

  if (e.name === "MediaNotReadyError") {
    const status = normalizeCode(e.status) ?? "UNKNOWN";
    return { error_code: `MEDIA_${status}`, outcome: "rejected", retryable: true };
  }

  const statusCode = typeof e.statusCode === "number" ? e.statusCode : undefined;

  if (e.name === "AppError" || statusCode !== undefined) {
    if (!statusCode) {
      const timedOut = e.code === "ECONNABORTED" || e.code === "ETIMEDOUT";
      return {
        error_code: timedOut ? "NETWORK_TIMEOUT" : "NETWORK_ERROR",
        outcome: "unknown",
        retryable: true,
      };
    }
    if (statusCode >= 500) {
      return { error_code: `HTTP_${statusCode}`, outcome: "unknown", retryable: true };
    }
    return {
      error_code: normalizeCode(e.code) ?? `HTTP_${statusCode}`,
      outcome: "rejected",
      retryable: statusCode === 408 || statusCode === 429,
    };
  }

  // Raw axios errors (e.g. the direct storage upload) carry a code only.
  if (e.code === "ECONNABORTED" || e.code === "ETIMEDOUT") {
    return { error_code: "NETWORK_TIMEOUT", outcome: "unknown", retryable: true };
  }
  if (e.code === "ERR_NETWORK") {
    return { error_code: "NETWORK_ERROR", outcome: "unknown", retryable: true };
  }
  return { error_code: "CLIENT_ERROR", outcome: "rejected", retryable: false };
}

/**
 * Maps an Expo permission response to the plan's result values. `blocked`
 * means the OS will not show the prompt again (the user must use Settings).
 */
export function permissionResultOf(response: {
  status?: string;
  granted?: boolean;
  canAskAgain?: boolean;
  accessPrivileges?: string;
}): PermissionResult {
  if (response.accessPrivileges === "limited") return "limited";
  if (response.granted || response.status === "granted") return "granted";
  return response.canAskAgain === false ? "blocked" : "denied";
}

/** Monotonic clock for durations within one process. */
export function now(): number {
  return typeof performance !== "undefined" && performance.now
    ? performance.now()
    : Date.now();
}

/** Test-only: restore module state between tests. */
export function __resetAnalyticsForTests(): void {
  initialized = false;
  appOpenedTracked = false;
  currentUserId = null;
  currentScreen = null;
}
