import { createSignal, onCleanup, type Accessor } from "solid-js";
import type { StoreApi } from "zustand/vanilla";

/**
 * Read a slice of a vanilla Zustand store as a Solid signal.
 * The subscription is torn down with the owning component.
 */
export function useStore<T, U>(store: StoreApi<T>, selector: (state: T) => U): Accessor<U> {
  const [value, setValue] = createSignal(selector(store.getState()));
  onCleanup(store.subscribe((state) => setValue(() => selector(state))));
  return value;
}
