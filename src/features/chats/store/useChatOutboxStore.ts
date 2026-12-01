import { ConfirmedVia } from "@/core/analytics";
import { UploadStage } from "@/features/media/services/uploadService";
import { createMMKV } from "react-native-mmkv";
import { create } from "zustand";
import {
  SendFailure,
  trackOutboxTransition,
  trackSendAttempted,
} from "../analytics/messageLifecycle";
import { SelectedAttachment } from "../components";

const storage = createMMKV({ id: "chat-outbox-storage" });
const OUTBOX_KEY = "chat_outbox_v1";

export type OutboxUploadStage = UploadStage;

export interface OutboxEntry {
  clientMessageId: string;
  ownerId: string;
  conversationId: string;
  text?: string;
  attachment?: SelectedAttachment | null;
  clientUploadId?: string;
  uploadedMediaId?: string;
  uploadStage?: OutboxUploadStage;
  replyToMessageId?: string;
  status: "pending" | "failed" | "sent";
  createdAt: string;
  error?: string;
  /** Set on hydration when the app was terminated while this send was pending. */
  interrupted?: boolean;
  /** Analytics: 1 for the first attempt, incremented by each accepted Retry. */
  attemptNumber?: number;
  /** Analytics: this operation failed or was interrupted at least once. */
  hadFailure?: boolean;
  /** Analytics: conversation type at send time, if known. */
  conversationType?: "direct" | "group";
}

export interface OutboxStatusUpdates {
  uploadedMediaId?: string;
  clientUploadId?: string;
  uploadStage?: OutboxUploadStage;
  error?: string;
  /** Which path observed the confirmation (analytics only, not persisted). */
  confirmedVia?: ConfirmedVia;
  /** Why the send failed (analytics only, not persisted). */
  failure?: SendFailure;
}

interface ChatOutboxStoreState {
  entries: Record<string, OutboxEntry>;
  addOutboxEntry: (entry: OutboxEntry) => void;
  updateOutboxStatus: (
    clientMessageId: string,
    status: "pending" | "failed" | "sent",
    updates?: OutboxStatusUpdates,
  ) => void;
  removeOutboxEntry: (clientMessageId: string) => void;
  getOutboxEntry: (clientMessageId: string) => OutboxEntry | undefined;
  getConversationOutbox: (
    ownerId: string,
    conversationId: string,
  ) => OutboxEntry[];
  getAllOutboxEntries: (ownerId?: string) => OutboxEntry[];
  clearActiveSession: (ownerId?: string) => void;
}

export const INTERRUPTED_SEND_ERROR =
  "Sending was interrupted. Tap retry to send.";

/**
 * R7: the outbox is loaded once per process, so any entry still "pending" at
 * load time belonged to a process that was terminated mid-send — nothing in
 * this process is working on it. Mark it failed + interrupted so the room
 * shows a Retry affordance. Payload, IDs and upload checkpoint are kept so
 * Retry resumes from the last confirmed stage. Confirmed ("sent") entries are
 * dropped: the server owns them now.
 */
export function normalizeHydratedOutbox(
  entries: Record<string, OutboxEntry>,
): Record<string, OutboxEntry> {
  const next: Record<string, OutboxEntry> = {};
  Object.values(entries).forEach((entry) => {
    if (!entry?.clientMessageId || entry.status === "sent") return;
    next[entry.clientMessageId] =
      entry.status === "pending"
        ? {
            ...entry,
            status: "failed",
            interrupted: true,
            error: INTERRUPTED_SEND_ERROR,
          }
        : entry;
  });
  return next;
}

function loadInitialOutbox(): Record<string, OutboxEntry> {
  try {
    const raw = storage.getString(OUTBOX_KEY);
    if (raw) {
      const normalized = normalizeHydratedOutbox(JSON.parse(raw));
      persistOutbox(normalized);
      return normalized;
    }
  } catch (e) {
    console.error("Failed to load outbox from storage", e);
  }
  return {};
}

function persistOutbox(entries: Record<string, OutboxEntry>) {
  try {
    storage.set(OUTBOX_KEY, JSON.stringify(entries));
  } catch (e) {
    console.error("Failed to persist outbox to storage", e);
  }
}

export const useChatOutboxStore = create<ChatOutboxStoreState>((set, get) => ({
  entries: loadInitialOutbox(),

  addOutboxEntry: (entry: OutboxEntry) => {
    const withAttempt: OutboxEntry = {
      ...entry,
      attemptNumber: entry.attemptNumber ?? 1,
    };
    set((state) => {
      const nextEntries = {
        ...state.entries,
        [entry.clientMessageId]: withAttempt,
      };
      persistOutbox(nextEntries);
      return { entries: nextEntries };
    });
    trackSendAttempted(withAttempt);
  },

  updateOutboxStatus: (
    clientMessageId: string,
    status: "pending" | "failed" | "sent",
    updates?: OutboxStatusUpdates,
  ) => {
    let transition = null as [OutboxEntry, OutboxEntry] | null;
    set((state) => {
      const existing = state.entries[clientMessageId];
      if (!existing) return state;
      // Server confirmation is final: a late HTTP failure (e.g. a lost
      // response after the socket already delivered the message) must not
      // turn a delivered message back into a failed one.
      if (existing.status === "sent" && status !== "sent") return state;

      const isRetry = existing.status === "failed" && status === "pending";
      const updated: OutboxEntry = {
        ...existing,
        status,
        attemptNumber: isRetry
          ? (existing.attemptNumber ?? 1) + 1
          : existing.attemptNumber,
        hadFailure:
          existing.hadFailure ||
          existing.interrupted ||
          existing.status === "failed" ||
          status === "failed" ||
          undefined,
        // A new attempt in this process supersedes the interruption
        interrupted: status === "pending" ? undefined : existing.interrupted,
        clientUploadId: updates?.clientUploadId ?? existing.clientUploadId,
        uploadedMediaId: updates?.uploadedMediaId ?? existing.uploadedMediaId,
        uploadStage: updates?.uploadStage ?? existing.uploadStage,
        error: updates?.error ?? existing.error,
      };

      const nextEntries = { ...state.entries, [clientMessageId]: updated };
      persistOutbox(nextEntries);
      transition = [existing, updated];
      return { entries: nextEntries };
    });
    if (transition) {
      const [prev, next] = transition;
      trackOutboxTransition(prev, next, {
        confirmedVia: updates?.confirmedVia,
        failure: updates?.failure,
      });
    }
  },

  removeOutboxEntry: (clientMessageId: string) => {
    set((state) => {
      if (!state.entries[clientMessageId]) return state;
      const nextEntries = { ...state.entries };
      delete nextEntries[clientMessageId];
      persistOutbox(nextEntries);
      return { entries: nextEntries };
    });
  },

  getOutboxEntry: (clientMessageId: string) => {
    return get().entries[clientMessageId];
  },

  getConversationOutbox: (ownerId: string, conversationId: string) => {
    return Object.values(get().entries).filter(
      (entry) =>
        entry.ownerId === ownerId && entry.conversationId === conversationId,
    );
  },

  getAllOutboxEntries: (ownerId?: string) => {
    const all = Object.values(get().entries);
    if (!ownerId) return all;
    return all.filter((entry) => entry.ownerId === ownerId);
  },

  clearActiveSession: (ownerId?: string) => {
    set((state) => {
      if (!ownerId) {
        return { entries: {} };
      }
      const nextEntries = { ...state.entries };
      Object.keys(nextEntries).forEach((id) => {
        if (nextEntries[id].ownerId === ownerId) {
          delete nextEntries[id];
        }
      });
      persistOutbox(nextEntries);
      return { entries: nextEntries };
    });
  },
}));
