import { identify, trackAppOpened, trackScreen } from "@/core/analytics";
import { useGetMe } from "@/features/settings/hooks/useProfile";
import { useAuthStore } from "@/store/useAuthStore";
import { usePathname, useSegments } from "expo-router";
import { useEffect } from "react";

/**
 * Root-level analytics: app_opened once per cold launch, the analytics
 * identity for the signed-in account, and screen_viewed on route change.
 */
export function useAnalyticsTracking(isAppReady: boolean) {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const { data: user } = useGetMe({ enabled: isAuthenticated });
  const userId = isAuthenticated ? user?.id : undefined;

  useEffect(() => {
    if (isAppReady) trackAppOpened();
  }, [isAppReady]);

  // Reset happens explicitly in logout(); here we only bind the identity.
  useEffect(() => {
    if (userId) identify(userId);
  }, [userId]);

  const pathname = usePathname();
  const segments = useSegments();
  const pattern = "/" + segments.join("/");

  // Keyed on the concrete pathname so opening another chat counts as a new
  // visit, but the reported name is the route pattern ("/chat/[id]"), which
  // never contains ids or query parameters.
  useEffect(() => {
    if (!isAppReady || !pathname) return;
    trackScreen(pattern === "/" ? "/index" : pattern);
  }, [isAppReady, pathname, pattern]);
}
