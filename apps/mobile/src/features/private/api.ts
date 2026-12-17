import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { gateFetch } from '@/core';

export class SpaceError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, method: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await gateFetch('private-spaces' + path, { method, body, signal });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const missing = !path && response.status === 404;
    throw new SpaceError(response.status, missing
      ? 'Espacios privados aún no está disponible en este servidor.'
      : data?.message || 'No pudimos completar esta acción.');
  }
  return data;
}

export function useResource<T>(path: string | null, watch = false) {
  const [result, setResult] = useState<{ path: string; revision: number; data?: T; error?: Error }>();
  const [revision, setRevision] = useState(0);
  useFocusEffect(useCallback(() => {
    if (path === null) return;
    const controller = new AbortController();
    let loading = false;
    async function load() {
      if (loading || path === null) return;
      loading = true;
      try {
        const data = await request<T>(path, 'GET', undefined, controller.signal);
        if (!controller.signal.aborted) setResult({ path, revision, data });
      } catch (reason) {
        if (controller.signal.aborted) return;
        const error = reason instanceof Error ? reason : new Error('No pudimos cargar el espacio.');
        const denied = error instanceof SpaceError && [401, 403, 404].includes(error.status);
        setResult(previous => ({ path, revision, error,
          data: watch && !denied && previous?.path === path ? previous.data : undefined }));
      } finally {
        loading = false;
      }
    }
    void load();
    if (!watch) return () => controller.abort();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void load();
    }, 30_000);
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') void load();
    });
    return () => {
      clearInterval(timer);
      listener.remove();
      controller.abort();
    };
  }, [path, revision, watch]));
  return {
    ...(result?.path === path && (result.data || result.revision === revision) ? result : {}),
    retry: () => { setResult(undefined); setRevision(value => value + 1); },
    refresh: () => setRevision(value => value + 1),
  };
}

export function useAction() {
  const lock = useRef(false);
  const [error, setError] = useState<Error>();
  const [busy, setBusy] = useState(false);
  async function run<T>(path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown) {
    if (lock.current) return;
    lock.current = true;
    setError(undefined);
    setBusy(true);
    try {
      return await request<T>(path, method, body);
    } catch (reason) {
      setError(reason instanceof Error ? reason : new Error('No pudimos completar esta acción.'));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}
