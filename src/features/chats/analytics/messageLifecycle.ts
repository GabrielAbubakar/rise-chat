import {
  ConfirmedVia,
  ConversationType,
  describeError,
  MessageType,
  now,
  SendFailureStage,
  track,
} from "@/core/analytics";
import type { OutboxEntry } from "../store/useChatOutboxStore";

/**
 * App-observed message lifecycle. The outbox store is the single place every
 * send outcome passes through (API response, socket echo, history reconcile),
 * and it never moves an entry out of "sent", so emitting from its transitions
 * gives exactly one confirmation per logical send — across Retry and restart,
 * since the "sent" status is persisted with the entry.
 */

export interface SendFailure {
  stage: SendFailureStage;
  error: unknown;
}

export interface OutboxTransitionMeta {
  confirmedVia?: ConfirmedVia;
  failure?: SendFailure;
}

// First-attempt start per operation. In memory only: durations are never
// computed across a process restart.
const acceptedAt = new Map<string, number>();

/** Coarse type from MIME / extension. The filename itself is never sent. */
export function attachmentMessageType(
  mimeType: string | null | undefined,
  uri: string,
): MessageType {
  const mime = mimeType ?? "";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  if (/\.(jpg|jpeg|png|webp|gif|heic)$/i.test(uri)) return "image";
  if (/\.(m4a|aac|mp3|wav|ogg)$/i.test(uri)) return "audio";
  if (/\.(mp4|mov|webm)$/i.test(uri)) return "video";
  return "document";
}

export function messageTypeOf(entry: OutboxEntry): MessageType {
  const attachment = entry.attachment;
  if (!attachment) return "text";
  return attachmentMessageType(attachment.mimeType, attachment.uri);
}

function baseProps(entry: OutboxEntry) {
  return {
    operation_id: entry.clientMessageId,
    message_type: messageTypeOf(entry),
    conversation_type: entry.conversationType as ConversationType | undefined,
    is_reply: Boolean(entry.replyToMessageId),
    attachment_count: entry.attachment ? 1 : 0,
    attempt_number: entry.attemptNumber ?? 1,
  };
}

export function trackSendAttempted(entry: OutboxEntry): void {
  acceptedAt.set(entry.clientMessageId, now());
  track("message_send_attempted", baseProps(entry), { ownerId: entry.ownerId });
}

export function trackOutboxTransition(
  prev: OutboxEntry,
  next: OutboxEntry,
  meta?: OutboxTransitionMeta,
): void {
  const options = { ownerId: next.ownerId };

  if (prev.status !== "sent" && next.status === "sent") {
    const via = meta?.confirmedVia ?? "api";
    const started = acceptedAt.get(next.clientMessageId);
    const duration_ms =
      started !== undefined ? Math.round(now() - started) : undefined;
    acceptedAt.delete(next.clientMessageId);

    track(
      "message_send_confirmed",
      { ...baseProps(next), confirmed_via: via, duration_ms },
      options,
    );
    // Recovery is a separate signal, never a second confirmation.
    if (prev.hadFailure || prev.status === "failed" || prev.interrupted) {
      track(
        "message_recovery_completed",
        { ...baseProps(next), confirmed_via: via, duration_ms },
        options,
      );
    }
    return;
  }

  if (prev.status === "pending" && next.status === "failed") {
    const info = describeError(meta?.failure?.error);
    track(
      "message_send_failed",
      {
        ...baseProps(next),
        failure_stage: meta?.failure?.stage ?? "message_submission",
        ...info,
      },
      options,
    );
    return;
  }

  if (prev.status === "failed" && next.status === "pending") {
    track("message_retry_started", baseProps(next), options);
  }
}

/** Test-only. */
export function __resetMessageLifecycleForTests(): void {
  acceptedAt.clear();
}
