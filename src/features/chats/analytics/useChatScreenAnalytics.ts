import { describeError, HistoryLoadKind, track } from "@/core/analytics";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect } from "react";

interface HistoryQueryState {
  error: unknown;
  errorUpdateCount: number;
  isFetchNextPageError: boolean;
  isRefetchError: boolean;
}

/**
 * conversation_opened: once per foreground visit, after the conversation has
 * resolved. Returning to the screen is a new visit; rerenders are not.
 *
 * history_load_failed: once per failed history fetch. Keyed on TanStack's
 * errorUpdateCount, which increments exactly once per failed fetch.
 */
export function useChatScreenAnalytics(
  conversationType: "direct" | "group" | undefined,
  history: HistoryQueryState,
) {
  useFocusEffect(
    useCallback(() => {
      if (conversationType) {
        track("conversation_opened", { conversation_type: conversationType });
      }
    }, [conversationType]),
  );

  const { errorUpdateCount } = history;
  const loadKind: HistoryLoadKind = history.isFetchNextPageError
    ? "older_page"
    : history.isRefetchError
      ? "refresh"
      : "initial";
  const errorCode = history.error
    ? describeError(history.error).error_code
    : null;

  useEffect(() => {
    if (errorUpdateCount === 0 || !errorCode) return;
    track("history_load_failed", { load_kind: loadKind, error_code: errorCode });
    // Only a new failure (count change) should emit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errorUpdateCount]);
}
