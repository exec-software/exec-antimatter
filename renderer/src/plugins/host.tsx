import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef,
  useSyncExternalStore, type ReactNode,
} from 'react';
import { getPluginRegistry, subscribePluginRegistry } from './registry';
import type { AntimatterPlugin, PluginActionContext, PluginActivationHost } from './types';

type HostValue = PluginActionContext & Pick<PluginActivationHost, 'runAction'>;
type ContextListener = Parameters<PluginActivationHost['onContextChanged']>[0];

const HostContext = createContext<HostValue | null>(null);

export function usePluginRegistry() {
  return useSyncExternalStore(subscribePluginRegistry, getPluginRegistry, getPluginRegistry);
}

export function usePluginHost(): HostValue {
  const host = useContext(HostContext);
  if (!host) throw new Error('Plugin surfaces must be rendered inside the desktop plugin host.');
  return host;
}

function PluginActivation({ plugin, host }: { plugin: AntimatterPlugin; host: PluginActivationHost }) {
  useEffect(() => {
    const subscriptions = new Set<() => void>();
    let active = true;
    let cleanup: ReturnType<NonNullable<AntimatterPlugin['activate']>>;
    function unsubscribeAll() {
      active = false;
      for (const unsubscribe of subscriptions) unsubscribe();
    }
    try {
      cleanup = plugin.activate?.({
        ...host,
        onContextChanged(listener) {
          if (!active) return () => {};
          const detach = host.onContextChanged(listener);
          function unsubscribe() {
            subscriptions.delete(unsubscribe);
            detach();
          }
          subscriptions.add(unsubscribe);
          return unsubscribe;
        },
      });
    } catch (error) {
      unsubscribeAll();
      console.error(`Plugin activation failed (${plugin.id})`, error);
    }
    return () => {
      try {
        cleanup?.();
      } catch (error) {
        console.error(`Plugin cleanup failed (${plugin.id})`, error);
      } finally {
        unsubscribeAll();
      }
    };
  }, [plugin, host]);
  return null;
}

export function PluginHostProvider({ context, children }: { context: PluginActionContext; children: ReactNode }) {
  const { plugins } = usePluginRegistry();
  const latest = useRef(context);
  const lastNotified = useRef(context);
  const listeners = useRef(new Set<ContextListener>());

  useLayoutEffect(() => { latest.current = context; }, [context]);

  const host = useMemo<PluginActivationHost>(() => ({
    getContext: () => latest.current,
    onContextChanged(listener) {
      const subscription: ContextListener = (next) => listener(next);
      listeners.current.add(subscription);
      return () => { listeners.current.delete(subscription); };
    },
    async runAction(id) {
      const action = getPluginRegistry().actions.find((entry) => entry.id === id);
      const current = latest.current;
      if (!action || action.visible?.(current) === false || action.enabled?.(current) === false) return false;
      await action.run(current);
      return true;
    },
  }), []);

  useEffect(() => {
    if (lastNotified.current === context) return;
    lastNotified.current = context;
    for (const listener of [...listeners.current]) {
      try {
        listener(context);
      } catch (error) {
        console.error('Plugin context listener failed', error);
      }
    }
  }, [context]);

  const value = useMemo(() => ({ ...context, runAction: host.runAction }), [context, host]);
  return (
    <HostContext.Provider value={value}>
      {plugins.filter((plugin) => plugin.activate).map((plugin) => (
        <PluginActivation key={plugin.id} plugin={plugin} host={host} />
      ))}
      {children}
    </HostContext.Provider>
  );
}

const preferenceEvent = 'antimatter:plugin-preference';
const emptyPreference = () => null;

/** Persistent per-profile UI preferences shared by plugin components and desktop windows. */
export function usePluginPreference<T>(pluginId: string, key: string, defaultValue: T, normalize?: (value: unknown) => T) {
  const storageKey = `antimatter:plugin:${encodeURIComponent(pluginId)}:${encodeURIComponent(key)}`;
  const read = useCallback(() => {
    try { return window.localStorage.getItem(storageKey); } catch { return null; }
  }, [storageKey]);
  const subscribe = useCallback((listener: () => void) => {
    const local = (event: Event) => {
      if ((event as CustomEvent<string>).detail === storageKey) listener();
    };
    const remote = (event: StorageEvent) => {
      if (event.key === null || event.key === storageKey) listener();
    };
    window.addEventListener(preferenceEvent, local);
    window.addEventListener('storage', remote);
    return () => {
      window.removeEventListener(preferenceEvent, local);
      window.removeEventListener('storage', remote);
    };
  }, [storageKey]);
  const raw = useSyncExternalStore(subscribe, read, emptyPreference);
  const value = useMemo(() => {
    if (raw === null) return defaultValue;
    try {
      const parsed = JSON.parse(raw);
      return normalize ? normalize(parsed) : parsed as T;
    } catch {
      return defaultValue;
    }
  }, [raw, defaultValue, normalize]);
  const setValue = useCallback((next: T) => {
    window.localStorage.setItem(storageKey, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(preferenceEvent, { detail: storageKey }));
  }, [storageKey]);
  return [value, setValue] as const;
}
