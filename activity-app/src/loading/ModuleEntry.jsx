import {createContext, useCallback, useContext, useMemo, useState} from 'react';

const ModuleEntryContext = createContext(null);

export function ModuleEntry({active = true, children}) {
  const entry = useMemo(() => ({startedAt: null, ready: false}), [active]);
  return <ModuleEntryContext.Provider value={active ? entry : null}>{children}</ModuleEntryContext.Provider>;
}

export function useModuleEntryRef(loading = false) {
  const entry = useContext(ModuleEntryContext);
  return useCallback(node => {
    if (!node || !entry || entry.ready) return;
    const now = performance.now();
    entry.startedAt ??= now;
    // Keep one entrance timeline, even when Suspense replaces its fallback.
    node.style.setProperty('--module-entry-delay', `${entry.startedAt - now}ms`);
    entry.ready = !loading;
  }, [entry, loading]);
}

export function ModuleReveal({as: Element = 'div', ...props}) {
  const entry = useContext(ModuleEntryContext);
  const [hadSkeleton] = useState(() => entry?.startedAt != null && !entry.ready);
  const ref = useModuleEntryRef();
  return <Element ref={ref} data-module-reveal={hadSkeleton ? '' : undefined} {...props} />;
}
