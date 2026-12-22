// Loads a view or dialog on first use and caches it so revisiting is instant.

import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';

export function lazyView<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  let resolved: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  return function Lazy(props: P) {
    const [Comp, setComp] = useState<ComponentType<P> | null>(() => resolved);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (resolved) {
        setComp(() => resolved);
        return;
      }
      let active = true;
      pending ??= load();
      pending
        .then((c) => {
          resolved = c;
          if (active) setComp(() => c);
        })
        .catch(() => {
          pending = null;
          if (active) setFailed(true);
        });
      return () => {
        active = false;
      };
    }, []);
    if (failed) return <p class="muted lazy-loading">This screen could not load. Check your connection and try again.</p>;
    if (!Comp) return <p class="muted lazy-loading">Loading…</p>;
    return <Comp {...props} />;
  };
}
