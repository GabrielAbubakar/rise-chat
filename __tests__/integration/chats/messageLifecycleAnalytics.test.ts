import {
  __resetAnalyticsForTests,
  identify,
  resetIdentity,
} from "@/core/analytics";
import { __resetMessageLifecycleForTests } from "@/features/chats/analytics/messageLifecycle";
import {
  normalizeHydratedOutbox,
  OutboxEntry,
  useChatOutboxStore,
} from "@/features/chats/store/useChatOutboxStore";
import { AppError } from "@/shared/utils/AppError";
import { logEvent } from "@react-native-firebase/analytics";

const logEventMock = logEvent as jest.Mock;
const OWNER = "user-A";

function events(name?: string) {
  return logEventMock.mock.calls
    .filter((c) => !name || c[1] === name)
    .map((c) => ({ name: c[1] as string, params: c[2] as Record<string, unknown> }));
}

function newEntry(id: string, overrides: Partial<OutboxEntry> = {}): OutboxEntry {
  return {
    clientMessageId: id,
    ownerId: OWNER,
    conversationId: "conv-1",
    text: "secret message body",
    status: "pending",
    createdAt: new Date().toISOString(),
    conversationType: "direct",
    ...overrides,
  };
}

const store = () => useChatOutboxStore.getState();

beforeEach(() => {
  store().clearActiveSession();
  __resetAnalyticsForTests();
  __resetMessageLifecycleForTests();
  identify(OWNER);
  jest.clearAllMocks();
});

describe("message lifecycle analytics", () => {
  it("emits one attempt with a stable operation id and no message text", () => {
    store().addOutboxEntry(newEntry("op-1"));
    const [attempt] = events("message_send_attempted");
    expect(attempt.params).toMatchObject({
      operation_id: "op-1",
      message_type: "text",
      conversation_type: "direct",
      is_reply: "false",
      attempt_number: 1,
    });
    expect(JSON.stringify(attempt.params)).not.toContain("secret message body");
  });

  it("counts one confirmation when API, socket and history all confirm", () => {
    store().addOutboxEntry(newEntry("op-2"));
    store().updateOutboxStatus("op-2", "sent", { confirmedVia: "socket" });
    store().updateOutboxStatus("op-2", "sent", { confirmedVia: "api" });
    store().updateOutboxStatus("op-2", "sent", { confirmedVia: "history" });

    const confirmed = events("message_send_confirmed");
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0].params.confirmed_via).toBe("socket");
    expect(typeof confirmed[0].params.duration_ms).toBe("number");
    expect(events("message_recovery_completed")).toHaveLength(0);
  });

  it("ignores a late HTTP failure after the socket confirmed", () => {
    store().addOutboxEntry(newEntry("op-3"));
    store().updateOutboxStatus("op-3", "sent", { confirmedVia: "socket" });
    store().updateOutboxStatus("op-3", "failed", {
      failure: { stage: "message_submission", error: new AppError("t", "ECONNABORTED") },
    });
    expect(events("message_send_failed")).toHaveLength(0);
  });

  it("reports timeout as unknown, then retry, confirmation and recovery once", () => {
    store().addOutboxEntry(newEntry("op-4"));
    store().updateOutboxStatus("op-4", "failed", {
      failure: {
        stage: "message_submission",
        error: new AppError("timeout", "ECONNABORTED"),
      },
    });
    const [failed] = events("message_send_failed");
    expect(failed.params).toMatchObject({
      operation_id: "op-4",
      failure_stage: "message_submission",
      error_code: "NETWORK_TIMEOUT",
      outcome: "unknown",
      retryable: "true",
      attempt_number: 1,
    });

    // Manual retry: same operation id, next attempt number.
    store().updateOutboxStatus("op-4", "pending");
    const [retry] = events("message_retry_started");
    expect(retry.params).toMatchObject({ operation_id: "op-4", attempt_number: 2 });

    store().updateOutboxStatus("op-4", "sent", { confirmedVia: "api" });
    store().updateOutboxStatus("op-4", "sent", { confirmedVia: "socket" });

    expect(events("message_send_confirmed")).toHaveLength(1);
    expect(events("message_send_confirmed")[0].params.attempt_number).toBe(2);
    expect(events("message_recovery_completed")).toHaveLength(1);
  });

  it("attributes upload failures to the media_upload stage", () => {
    store().addOutboxEntry(
      newEntry("op-5", {
        text: undefined,
        attachment: { uri: "file:///tmp/photo.jpg", mimeType: "image/jpeg" } as never,
      }),
    );
    store().updateOutboxStatus("op-5", "failed", {
      failure: { stage: "media_upload", error: new AppError("x", "ERR", 500) },
    });
    const [failed] = events("message_send_failed");
    expect(failed.params).toMatchObject({
      message_type: "image",
      attachment_count: 1,
      failure_stage: "media_upload",
      error_code: "HTTP_500",
    });
    expect(JSON.stringify(failed.params)).not.toContain("photo.jpg");
  });

  it("after a restart, a history confirmation of an interrupted send is one confirmation plus recovery", () => {
    // Persisted pending entry from a killed process.
    const hydrated = normalizeHydratedOutbox({ "op-6": newEntry("op-6") });
    useChatOutboxStore.setState({ entries: hydrated });

    store().updateOutboxStatus("op-6", "sent", { confirmedVia: "history" });
    store().updateOutboxStatus("op-6", "sent", { confirmedVia: "history" });

    const confirmed = events("message_send_confirmed");
    expect(confirmed).toHaveLength(1);
    // No duration across processes.
    expect(confirmed[0].params.duration_ms).toBeUndefined();
    expect(events("message_recovery_completed")).toHaveLength(1);
  });

  it("does not relabel account A's late confirmation as account B", () => {
    store().addOutboxEntry(newEntry("op-7"));
    resetIdentity();
    identify("user-B");
    jest.clearAllMocks();

    store().updateOutboxStatus("op-7", "sent", { confirmedVia: "socket" });
    expect(events()).toHaveLength(0);
  });
});
