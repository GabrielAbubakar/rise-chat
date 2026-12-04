import {
  __resetAnalyticsForTests,
  countBucket,
  describeError,
  identify,
  permissionResultOf,
  resetIdentity,
  track,
  trackAppOpened,
  trackScreen,
} from "@/core/analytics";
import { AppError } from "@/shared/utils/AppError";
import {
  logEvent,
  resetAnalyticsData,
  setUserId,
} from "@react-native-firebase/analytics";

const logEventMock = logEvent as jest.Mock;

function lastParams(): Record<string, unknown> {
  return logEventMock.mock.calls.at(-1)?.[2];
}

beforeEach(() => {
  __resetAnalyticsForTests();
  jest.clearAllMocks();
});

describe("tracking wrapper", () => {
  it("adds event_id and occurred_at to every event", () => {
    track("otp_requested", { is_resend: false });
    expect(logEventMock).toHaveBeenCalledTimes(1);
    expect(logEventMock.mock.calls[0][1]).toBe("otp_requested");
    const params = lastParams();
    expect(params.is_resend).toBe("false");
    expect(typeof params.event_id).toBe("string");
    expect(typeof params.occurred_at).toBe("string");
  });

  it("drops non-allowlisted keys such as message text, OTPs, phone numbers and URLs", () => {
    track("otp_requested", {
      is_resend: true,
      // Simulate untyped callers trying to leak private data.
      ...({
        code: "1234",
        phone_number: "+2348000000000",
        text: "hello there",
        token: "ExponentPushToken[abc]",
        url: "https://cdn.example.com/file.jpg",
        file_name: "passport.jpg",
      } as object),
    } as never);
    const params = lastParams();
    expect(Object.keys(params).sort()).toEqual(
      ["event_id", "is_resend", "occurred_at"].sort(),
    );
  });

  it("drops values that fail their rule", () => {
    track("message_send_failed", {
      operation_id: "op with spaces and https://x.y",
      message_type: "sticker" as never,
      is_reply: false,
      attachment_count: 1,
      attempt_number: 1,
      failure_stage: "message_submission",
      error_code: "Network Error: socket hang up at 10.0.0.1",
      outcome: "unknown",
      retryable: true,
    });
    const params = lastParams();
    expect(params.operation_id).toBeUndefined();
    expect(params.message_type).toBeUndefined();
    expect(params.error_code).toBeUndefined();
    expect(params.outcome).toBe("unknown");
  });

  it("never throws into the caller when the SDK fails", () => {
    logEventMock.mockImplementationOnce(() => {
      throw new Error("native module missing");
    });
    expect(() => track("app_opened", {})).not.toThrow();
  });

  it("emits app_opened once per process", () => {
    trackAppOpened();
    trackAppOpened();
    expect(
      logEventMock.mock.calls.filter((c) => c[1] === "app_opened"),
    ).toHaveLength(1);
  });

  it("attaches the current screen name to later events", () => {
    trackScreen("/chat/[id]");
    track("otp_requested", { is_resend: false });
    expect(lastParams().screen_name).toBe("/chat/[id]");
  });
});

describe("identity", () => {
  it("drops an async event from account A once the identity is B", () => {
    identify("user-A");
    resetIdentity();
    identify("user-B");
    track("group_left", {}, { ownerId: "user-A" });
    expect(logEventMock).not.toHaveBeenCalled();

    track("group_left", {}, { ownerId: "user-B" });
    expect(logEventMock).toHaveBeenCalledTimes(1);
  });

  it("drops owned events after logout", () => {
    identify("user-A");
    resetIdentity();
    track("group_left", {}, { ownerId: "user-A" });
    expect(logEventMock).not.toHaveBeenCalled();
  });

  it("clears the SDK user id and analytics data on reset", () => {
    identify("user-A");
    resetIdentity();
    expect(setUserId).toHaveBeenLastCalledWith(expect.anything(), null);
    expect(resetAnalyticsData).toHaveBeenCalled();
  });
});

describe("describeError", () => {
  it("marks a timeout as unknown and retryable", () => {
    expect(describeError(new AppError("timeout of 10000ms", "ECONNABORTED"))).toEqual({
      error_code: "NETWORK_TIMEOUT",
      outcome: "unknown",
      retryable: true,
    });
  });

  it("marks a 4xx as rejected with a bounded code", () => {
    expect(describeError(new AppError("bad", "Bad Request", 400))).toEqual({
      error_code: "BAD_REQUEST",
      outcome: "rejected",
      retryable: false,
    });
  });

  it("marks a 5xx as unknown", () => {
    expect(describeError(new AppError("boom", "X", 503)).outcome).toBe("unknown");
  });

  it("never forwards a raw message", () => {
    const info = describeError(new Error("user +2348000000000 not found"));
    expect(info.error_code).toBe("CLIENT_ERROR");
  });
});

describe("helpers", () => {
  it("buckets counts", () => {
    expect([0, 1, 3, 10, 50, 500].map(countBucket)).toEqual([
      "0",
      "1",
      "2-5",
      "6-20",
      "21-100",
      "101+",
    ]);
  });

  it("maps permission responses", () => {
    expect(permissionResultOf({ granted: true })).toBe("granted");
    expect(permissionResultOf({ granted: false, canAskAgain: true })).toBe("denied");
    expect(permissionResultOf({ granted: false, canAskAgain: false })).toBe("blocked");
    expect(
      permissionResultOf({ granted: true, accessPrivileges: "limited" }),
    ).toBe("limited");
  });
});
