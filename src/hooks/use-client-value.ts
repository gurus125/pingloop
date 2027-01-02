import { useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};

/** Value computed only on the client (null during SSR/hydration) without setState-in-effect. */
export function useClientValue<T>(getter: () => T): T | null {
  return useSyncExternalStore(noopSubscribe, getter, () => null);
}

export function useMounted(): boolean {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}
