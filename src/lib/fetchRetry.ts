const backoff = [400, 900, 1800];
const maxRetryAfterMs = 5000;
const transientStatuses = new Set([429, 500, 502, 503, 504]);
export const isTransientStatus = (status: number) => transientStatuses.has(status);
type AssetOptions = {signal?: AbortSignal; cache?: RequestCache};

function abortReason(signal?: AbortSignal) {
  return signal?.reason ?? new DOMException('Request aborted', 'AbortError');
}

function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(abortReason(signal)); return; }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(abortReason(signal));
    }
    signal?.addEventListener('abort', abort, {once:true});
  });
}

// Only idempotent asset GETs. Include body reads in the same attempt budget: a
// connection can fail after the headers arrive. Malformed JSON is not transient.
async function loadAsset<T>(url: string, {signal, cache}: AssetOptions, read: (response: Response) => T | Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw abortReason(signal);
    let delay = backoff[attempt];
    try {
      const response = await fetch(url, {signal, cache: attempt ? 'no-cache' : cache});
      if (response.ok) return await read(response);
      const error = new Error(`${url} HTTP ${response.status}`);
      if (!isTransientStatus(response.status) || attempt === backoff.length) throw error;
      const seconds = response.headers.get('Retry-After')?.trim();
      if (seconds && /^\d+(?:\.\d+)?$/.test(seconds))
        delay = Math.max(delay, Math.min(maxRetryAfterMs, Number(seconds) * 1000));
    } catch (error) {
      if (signal?.aborted) throw abortReason(signal);
      if (!(error instanceof TypeError) || attempt === backoff.length) throw error;
    }
    await wait(delay, signal);
  }
}

export function fetchWithRetry(url: string, options: AssetOptions = {}): Promise<Response> {
  return loadAsset(url, options, response => response);
}

export function fetchJsonWithRetry<T = unknown>(url: string, options: AssetOptions = {}): Promise<T> {
  return loadAsset(url, options, response => response.json());
}
