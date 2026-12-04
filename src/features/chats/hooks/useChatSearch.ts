import { countBucket, track } from "@/core/analytics";
import { useEffect, useMemo, useState } from "react";
import { MessageResponseDto } from "../types";

export interface UseChatSearchOptions {
  messages: MessageResponseDto[];
  initialSearching?: boolean;
  onScrollToIndex?: (index: number) => void;
}

export function useChatSearch({
  messages,
  initialSearching = false,
  onScrollToIndex,
}: UseChatSearchOptions) {
  const [isSearching, setIsSearching] = useState(initialSearching);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);

  // Compute matching indices for search
  const matchingIndices = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return [];
    const indices: number[] = [];
    messages.forEach((item, index) => {
      if ((item.text || "").toLowerCase().includes(query)) {
        indices.push(index);
      }
    });
    return indices;
  }, [searchQuery, messages]);

  const [prevQuery, setPrevQuery] = useState(searchQuery);

  if (searchQuery !== prevQuery) {
    setPrevQuery(searchQuery);
    setCurrentMatchIndex(0);
  }

  useEffect(() => {
    if (matchingIndices.length > 0 && onScrollToIndex) {
      onScrollToIndex(matchingIndices[0]);
    }
  }, [matchingIndices, onScrollToIndex]);

  // search_completed once the query settles, with buckets only (never the
  // query text). Typing resets the timer, so keystrokes do not each emit.
  const settledQueryLength = searchQuery.trim().length;
  const resultCount = matchingIndices.length;
  useEffect(() => {
    if (settledQueryLength === 0) return;
    const timer = setTimeout(() => {
      track("search_completed", {
        search_scope: "conversation",
        result_count_bucket: countBucket(resultCount),
        query_length_bucket: countBucket(settledQueryLength),
      });
    }, 1000);
    return () => clearTimeout(timer);
  }, [settledQueryLength, resultCount, searchQuery]);

  const handlePrevMatch = () => {
    if (matchingIndices.length === 0) return;
    const nextIdx =
      currentMatchIndex > 0
        ? currentMatchIndex - 1
        : matchingIndices.length - 1;
    setCurrentMatchIndex(nextIdx);
    if (onScrollToIndex) {
      onScrollToIndex(matchingIndices[nextIdx]);
    }
  };

  const handleNextMatch = () => {
    if (matchingIndices.length === 0) return;
    const nextIdx =
      currentMatchIndex < matchingIndices.length - 1
        ? currentMatchIndex + 1
        : 0;
    setCurrentMatchIndex(nextIdx);
    if (onScrollToIndex) {
      onScrollToIndex(matchingIndices[nextIdx]);
    }
  };

  const handleExitSearch = () => {
    setIsSearching(false);
    setSearchQuery("");
    setCurrentMatchIndex(0);
  };

  return {
    isSearching,
    setIsSearching,
    searchQuery,
    setSearchQuery,
    currentMatchIndex,
    matchingIndices,
    handlePrevMatch,
    handleNextMatch,
    handleExitSearch,
  };
}
