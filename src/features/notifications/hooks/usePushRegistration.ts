import { useAuthStore } from "@/store/useAuthStore";
import * as Notifications from "expo-notifications";
import { useEffect } from "react";
import { registerPushDevice } from "../services/pushRegistration";

/**
 * Keeps this installation's Expo push token registered with the backend while
 * the user is signed in: on login / app start, and whenever the OS rotates the
 * native push token.
 */
export function usePushRegistration(enabled = true): void {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);

  useEffect(() => {
    if (!enabled || !isAuthenticated) return;

    registerPushDevice();

    // Fires with the new native token; re-fetch the Expo token and re-register.
    const subscription = Notifications.addPushTokenListener(() => {
      registerPushDevice();
    });

    return () => subscription.remove();
  }, [enabled, isAuthenticated]);
}
