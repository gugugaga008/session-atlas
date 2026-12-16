import { aiCardsList } from "@/aiApi";
import { notifyState, state } from "@/state";

let loadingPromise: Promise<void> | null = null;

export async function reloadCardsData(): Promise<void> {
  if (loadingPromise) return loadingPromise;
  state.cards.loading = true;
  notifyState();
  loadingPromise = (async () => {
    const list = await aiCardsList({ status: "all" });
    state.cards.loading = false;
    if (list) {
      state.cards.items = list;
      state.cards.loaded = true;
    }
    notifyState();
    loadingPromise = null;
  })();
  return loadingPromise;
}

export function applyCardList(items: import("@/aiTypes").ExperienceCard[]): void {
  state.cards.items = items;
  state.cards.loaded = true;
  notifyState();
}
