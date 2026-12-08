import { lazy, type ComponentType } from "react";

const RELOADED = "bb-chunk-reload";

/**
 * React.lazy for a named page export. If the chunk can't be fetched because the server was updated
 * while this tab stayed open (old hashed file names are gone), reload once to pick up the new build
 * instead of showing a blank page.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyPage<M, K extends keyof M>(load: () => Promise<M>, name: K): M[K] & ComponentType<any> {
  return lazy(async () => {
    try {
      const mod = await load();
      sessionStorage.removeItem(RELOADED);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return { default: mod[name] as ComponentType<any> };
    } catch (err) {
      if (navigator.onLine && !sessionStorage.getItem(RELOADED)) {
        sessionStorage.setItem(RELOADED, "1");
        window.location.reload();
        return new Promise<never>(() => undefined);
      }
      throw err;
    }
  }) as unknown as M[K] & ComponentType<any>;
}
