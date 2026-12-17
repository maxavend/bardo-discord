// fetch con tiempo límite y cancelación combinada, sin AbortSignal.timeout.
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export function withTimeout(fetchImpl: FetchLike, timeoutMs: number): FetchLike {
  return (input, init = {}) => {
    const controller = new AbortController();
    const outer = init.signal;
    const onAbort = () => controller.abort();
    if (outer) {
      if (outer.aborted) controller.abort();
      else outer.addEventListener('abort', onAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return fetchImpl(input, { ...init, signal: controller.signal }).finally(() => {
      clearTimeout(timer);
      outer?.removeEventListener?.('abort', onAbort);
    });
  };
}

export async function readJson<T = unknown>(response: Response): Promise<T | null> {
  try {
    const text = await response.text();
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  const noBody = status === 204 || status === 304;
  return new Response(noBody ? null : JSON.stringify(body ?? null), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

export const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
