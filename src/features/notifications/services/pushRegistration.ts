import { describeError, permissionResultOf, track } from "@/core/analytics";
import { tokenStorage } from "@/services/api/token";
import { AppError } from "@/shared/utils";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { pushDevicesApi } from "../api";
import { PushPlatform } from "../types";
import { getInstallationId } from "./installationId";

export const DEFAULT_CHANNEL_ID = "default";

// Show notifications while the app is in the foreground.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

// Token + session generation of the last successful registration, so repeated
// calls within the same login don't hit the API again for an unchanged token.
let lastRegistered: { token: string; session: number } | null = null;
let inFlight: Promise<void> | null = null;

function getPushPlatform(): PushPlatform | null {
  if (Platform.OS === "ios" || Platform.OS === "android") return Platform.OS;
  return null;
}

async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  // Must exist before requesting permission / tokens on Android 13+.
  await Notifications.setNotificationChannelAsync(DEFAULT_CHANNEL_ID, {
    name: "Messages",
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 250, 250],
  });
}

async function hasPermission(): Promise<boolean> {
  const isGranted = (s: Notifications.NotificationPermissionsStatus) =>
    s.granted ||
    s.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL ||
    s.ios?.status === Notifications.IosAuthorizationStatus.EPHEMERAL;

  const existing = await Notifications.getPermissionsAsync();
  if (isGranted(existing)) return true;
  if (!existing.canAskAgain) return false;

  const requested = await Notifications.requestPermissionsAsync();
  track("permission_result", {
    permission_type: "notifications",
    result: isGranted(requested) ? "granted" : permissionResultOf(requested),
  });
  return isGranted(requested);
}

function getProjectId(): string | undefined {
  return (
    Constants.expoConfig?.extra?.eas?.projectId ??
    Constants.easConfig?.projectId
  );
}

async function doRegister(): Promise<void> {
  const platform = getPushPlatform();
  if (!platform) return;

  await ensureAndroidChannel();
  if (!(await hasPermission())) {
    console.log("🔕 [Push] Notification permission not granted; skipping.");
    return;
  }

  const projectId = getProjectId();
  if (!projectId) {
    console.warn("⚠️ [Push] No EAS projectId configured; skipping.");
    return;
  }

  const session = tokenStorage.getSessionGeneration();
  const { data: token } = await Notifications.getExpoPushTokenAsync({
    projectId,
  });
  console.log("🔔 [Push] Expo push token:", token);

  if (lastRegistered?.token === token && lastRegistered.session === session) {
    return;
  }

  try {
    await pushDevicesApi.register(getInstallationId(), { platform, token });
  } catch (e) {
    if (tokenStorage.getSessionGeneration() === session) {
      track("push_registration_failed", {
        platform,
        error_code: describeError(e).error_code,
      });
    }
    if (e instanceof AppError && e.statusCode === 503) {
      console.log("🔕 [Push] Push notifications disabled on server.");
      return;
    }
    throw e;
  }

  // Ignore the result if the user logged out while the request was in flight.
  if (tokenStorage.getSessionGeneration() !== session) return;

  lastRegistered = { token, session };
  // Never includes the push token.
  track("push_registration_completed", { platform });
  console.log("🔔 [Push] Device registered for push notifications.");
}

/**
 * Registers (or rotates) this installation's Expo push token with the backend.
 * Safe to call repeatedly; concurrent calls share one in-flight request.
 * Never throws.
 */
export function registerPushDevice(): Promise<void> {
  if (!inFlight) {
    inFlight = doRegister()
      .catch((e) => {
        console.warn("⚠️ [Push] Registration failed:", e?.message ?? e);
      })
      .finally(() => {
        inFlight = null;
      });
  }
  return inFlight;
}

/**
 * Best-effort unregister of this installation. Call while the access token is
 * still valid (i.e. before clearing tokens on logout). Never throws.
 */
export async function unregisterPushDevice(timeoutMs = 5000): Promise<void> {
  lastRegistered = null;
  if (!getPushPlatform()) return;

  try {
    await Promise.race([
      pushDevicesApi.unregister(getInstallationId()),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("timeout")), timeoutMs),
      ),
    ]);
  } catch (e: any) {
    console.warn("⚠️ [Push] Unregister failed:", e?.message ?? e);
  }
}

/** Forget the cached registration so the next login re-registers. */
export function resetPushRegistration(): void {
  lastRegistered = null;
}
