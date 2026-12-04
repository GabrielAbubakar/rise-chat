/**
 * Event contract for app-observed analytics (see docs/analytics-tracking-plan.md).
 *
 * `AnalyticsEventMap` is the compile-time contract: every `track()` call must
 * use one of these names with exactly these properties. `PROPERTY_RULES` is
 * the runtime allowlist: any key not listed, or any value that fails its rule,
 * is dropped before it reaches the SDK. Message text, search terms, phone
 * numbers, contact lists, OTPs, tokens, filenames and URLs have no key here,
 * so they cannot be sent.
 */

export const ANALYTICS_SCHEMA_VERSION = 1;

export type ConversationType = "direct" | "group";
export type MessageType = "text" | "image" | "audio" | "video" | "document";
export type Outcome = "confirmed" | "rejected" | "unknown";
export type CountBucket = "0" | "1" | "2-5" | "6-20" | "21-100" | "101+";
export type SendFailureStage = "media_upload" | "message_submission";
export type UploadFailureStage =
  | "authorization"
  | "read"
  | "transfer"
  | "completion";
export type ConfirmedVia = "api" | "socket" | "history";
export type HistoryLoadKind = "initial" | "older_page" | "refresh";
export type MediaPurpose = "message_attachment" | "profile_avatar" | "group_avatar";
export type MessageAction = "edit" | "delete" | "reaction_set" | "reaction_removed";
export type ConversationSetting = "mute" | "archive" | "favourite" | "pin";
export type SecurityFeature = "pin" | "biometric";
export type AttachmentSource = "camera" | "library" | "files";
export type PermissionType =
  | "camera"
  | "photos"
  | "microphone"
  | "contacts"
  | "notifications";
export type PermissionResult = "granted" | "limited" | "denied" | "blocked";
export type OtpFailureReason =
  | "invalid_code"
  | "expired"
  | "rate_limited"
  | "network"
  | "unknown";

interface SendBase {
  operation_id: string;
  message_type: MessageType;
  conversation_type?: ConversationType;
  is_reply: boolean;
  attachment_count: number;
  attempt_number: number;
}

interface FailureProps {
  error_code: string;
  outcome: Outcome;
  retryable: boolean;
}

export interface AnalyticsEventMap {
  // App and navigation
  app_opened: Record<string, never>;
  screen_viewed: { screen_name: string };

  // Authentication and onboarding
  otp_requested: { is_resend: boolean };
  otp_verification_failed: { reason: OtpFailureReason; error_code: string };
  login_completed: { profile_complete: boolean };
  logout_completed: Record<string, never>;
  onboarding_started: Record<string, never>;
  onboarding_completed: { has_avatar: boolean };

  // Conversations
  conversation_opened: { conversation_type: ConversationType };
  conversation_creation_confirmed: {
    conversation_type: ConversationType;
    member_count_bucket: CountBucket;
  };
  history_load_failed: { load_kind: HistoryLoadKind; error_code: string };
  history_retry_started: { load_kind: HistoryLoadKind };

  // Message lifecycle
  message_send_attempted: SendBase;
  message_send_confirmed: SendBase & {
    confirmed_via: ConfirmedVia;
    duration_ms?: number;
  };
  message_send_failed: SendBase &
    FailureProps & { failure_stage: SendFailureStage };
  message_retry_started: SendBase;
  message_recovery_completed: SendBase & {
    confirmed_via: ConfirmedVia;
    duration_ms?: number;
  };

  // Media
  attachment_selected: { message_type: MessageType; source: AttachmentSource };
  media_upload_started: {
    upload_id: string;
    message_type: MessageType;
    purpose: MediaPurpose;
    is_retry: boolean;
  };
  media_upload_completed: {
    upload_id: string;
    message_type: MessageType;
    purpose: MediaPurpose;
    is_retry: boolean;
    duration_ms: number;
  };
  media_upload_failed: FailureProps & {
    upload_id: string;
    message_type: MessageType;
    purpose: MediaPurpose;
    is_retry: boolean;
    failure_stage: UploadFailureStage;
  };

  // Additional features
  message_action_completed: { action: MessageAction };
  group_member_added: { member_count_bucket: CountBucket };
  group_left: Record<string, never>;
  search_completed: {
    search_scope: "conversation" | "users";
    result_count_bucket: CountBucket;
    query_length_bucket: CountBucket;
  };
  contact_discovery_completed: {
    matched_count_bucket: CountBucket;
    unmatched_count_bucket: CountBucket;
  };
  push_registration_completed: { platform: string };
  push_registration_failed: { platform: string; error_code: string };
  conversation_setting_changed: {
    setting: ConversationSetting;
    enabled: boolean;
  };
  security_setting_changed: { feature: SecurityFeature; enabled: boolean };
  permission_result: {
    permission_type: PermissionType;
    result: PermissionResult;
  };
}

export type AnalyticsEventName = keyof AnalyticsEventMap;

type Rule =
  | { kind: "enum"; values: readonly string[] }
  | { kind: "bool" }
  | { kind: "int"; max: number }
  | { kind: "id" }
  | { kind: "code" }
  | { kind: "screen" };

const BUCKETS: readonly CountBucket[] = ["0", "1", "2-5", "6-20", "21-100", "101+"];
const MESSAGE_TYPES: readonly MessageType[] = ["text", "image", "audio", "video", "document"];

/** Runtime property allowlist. A key missing here is never sent. */
export const PROPERTY_RULES: Record<string, Rule> = {
  // Common
  event_id: { kind: "id" },
  screen_name: { kind: "screen" },

  // Auth
  is_resend: { kind: "bool" },
  reason: {
    kind: "enum",
    values: ["invalid_code", "expired", "rate_limited", "network", "unknown"],
  },
  profile_complete: { kind: "bool" },
  has_avatar: { kind: "bool" },

  // Conversations
  conversation_type: { kind: "enum", values: ["direct", "group"] },
  member_count_bucket: { kind: "enum", values: BUCKETS },
  load_kind: { kind: "enum", values: ["initial", "older_page", "refresh"] },

  // Messages
  operation_id: { kind: "id" },
  message_type: { kind: "enum", values: MESSAGE_TYPES },
  is_reply: { kind: "bool" },
  attachment_count: { kind: "int", max: 20 },
  attempt_number: { kind: "int", max: 1000 },
  confirmed_via: { kind: "enum", values: ["api", "socket", "history"] },
  duration_ms: { kind: "int", max: 7 * 24 * 60 * 60 * 1000 },
  failure_stage: {
    kind: "enum",
    values: [
      "media_upload",
      "message_submission",
      "authorization",
      "read",
      "transfer",
      "completion",
    ],
  },
  error_code: { kind: "code" },
  outcome: { kind: "enum", values: ["confirmed", "rejected", "unknown"] },
  retryable: { kind: "bool" },

  // Media
  upload_id: { kind: "id" },
  purpose: {
    kind: "enum",
    values: ["message_attachment", "profile_avatar", "group_avatar"],
  },
  is_retry: { kind: "bool" },
  source: { kind: "enum", values: ["camera", "library", "files"] },

  // Features
  action: {
    kind: "enum",
    values: ["edit", "delete", "reaction_set", "reaction_removed"],
  },
  search_scope: { kind: "enum", values: ["conversation", "users"] },
  result_count_bucket: { kind: "enum", values: BUCKETS },
  query_length_bucket: { kind: "enum", values: BUCKETS },
  matched_count_bucket: { kind: "enum", values: BUCKETS },
  unmatched_count_bucket: { kind: "enum", values: BUCKETS },
  platform: { kind: "enum", values: ["ios", "android", "web", "unknown"] },
  setting: { kind: "enum", values: ["mute", "archive", "favourite", "pin"] },
  feature: { kind: "enum", values: ["pin", "biometric"] },
  enabled: { kind: "bool" },
  permission_type: {
    kind: "enum",
    values: ["camera", "photos", "microphone", "contacts", "notifications"],
  },
  result: { kind: "enum", values: ["granted", "limited", "denied", "blocked"] },
};

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,39}$/;
// Route patterns only ("/chat/[id]"), never concrete ids or query strings.
const SCREEN_PATTERN = /^[A-Za-z0-9_\-/()[\].]{1,100}$/;

export type SanitizedValue = string | number;

/** Returns the value to send, or undefined if the rule rejects it. */
export function sanitizeProperty(
  key: string,
  value: unknown,
): SanitizedValue | undefined {
  const rule = PROPERTY_RULES[key];
  if (!rule || value === undefined || value === null) return undefined;

  switch (rule.kind) {
    case "bool":
      // GA4 drops boolean parameters, so send them as strings.
      return typeof value === "boolean" ? String(value) : undefined;
    case "int":
      return typeof value === "number" &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= rule.max
        ? Math.round(value)
        : undefined;
    case "enum":
      return typeof value === "string" && rule.values.includes(value)
        ? value
        : undefined;
    case "id":
      return typeof value === "string" && ID_PATTERN.test(value)
        ? value
        : undefined;
    case "code":
      return typeof value === "string" && CODE_PATTERN.test(value)
        ? value
        : undefined;
    case "screen":
      return typeof value === "string" && SCREEN_PATTERN.test(value)
        ? value
        : undefined;
  }
}

/** Coarse count buckets so aggregates never expose exact sizes. */
export function countBucket(n: number): CountBucket {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n === 1) return "1";
  if (n <= 5) return "2-5";
  if (n <= 20) return "6-20";
  if (n <= 100) return "21-100";
  return "101+";
}
