import { useSyncExternalStore } from "react";
import { state, stateRevision, subscribeState } from "@/state";

/** Re-renders the calling component whenever mutable app state is updated. */
export function useAppState() {
  useSyncExternalStore(subscribeState, stateRevision, stateRevision);
  return state;
}
