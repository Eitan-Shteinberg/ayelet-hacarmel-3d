import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {fetchJsonWithRetry, fetchWithRetry} from './fetchRetry';

const url = '/data/scene-metadata.json';
const failure = (status: number, retryAfter?: string) =>
  new Response(null, {status, headers:retryAfter === undefined ? undefined : {'Retry-After':retryAfter}});

beforeEach(() => {vi.useFakeTimers(); vi.setSystemTime(0);});
afterEach(() => {vi.useRealTimers(); vi.unstubAllGlobals();});

it('recovers from two 503s after 400 and 900 ms and returns the decoded data', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(failure(503)).mockResolvedValueOnce(failure(503))
    .mockResolvedValueOnce(new Response('{"ok":true}'));
  vi.stubGlobal('fetch', fetcher);
  const result = fetchJsonWithRetry(url);
  for (const [ms, attempts] of [[399,1],[1,2],[899,2],[1,3]]) {
    await vi.advanceTimersByTimeAsync(ms);
    expect(fetcher).toHaveBeenCalledTimes(attempts);
  }
  await expect(result).resolves.toEqual({ok:true});
});

it.each([400,403,404])('fails HTTP %i immediately', async status => {
  const fetcher = vi.fn().mockResolvedValue(failure(status));
  vi.stubGlobal('fetch', fetcher);
  await expect(fetchWithRetry(url)).rejects.toThrow(`${url} HTTP ${status}`);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('uses one four-attempt budget for network failures and temporary HTTP errors', async () => {
  const times:number[] = [];
  vi.stubGlobal('fetch', vi.fn(async () => {
    times.push(Date.now());
    if (times.length === 1) throw new TypeError('Failed to fetch');
    return failure([0,502,504,500][times.length-1]);
  }));
  const rejected = expect(fetchWithRetry(url)).rejects.toThrow('HTTP 500');
  await vi.runAllTimersAsync(); await rejected;
  expect(times).toEqual([0,400,1300,3100]);
});

it.each([['2',2000],['9999',5000],['invalid',400]])('bounds numeric Retry-After and ignores invalid hints (%s)', async (hint, delay) => {
  const fetcher = vi.fn().mockResolvedValueOnce(failure(429,String(hint))).mockResolvedValueOnce(new Response());
  vi.stubGlobal('fetch', fetcher);
  const result = fetchWithRetry(url);
  await vi.advanceTimersByTimeAsync(Number(delay)-1);
  expect(fetcher).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  await expect(result).resolves.toBeInstanceOf(Response);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('cancels the delay immediately, and does not start an already aborted request', async () => {
  const fetcher = vi.fn().mockRejectedValue(new TypeError('Network down'));
  vi.stubGlobal('fetch',fetcher);
  const controller = new AbortController();
  const pending = fetchWithRetry(url, controller);
  await vi.advanceTimersByTimeAsync(1);
  expect(vi.getTimerCount()).toBe(1);
  controller.abort();
  await expect(pending).rejects.toMatchObject({name:'AbortError'});
  expect(vi.getTimerCount()).toBe(0);
  await expect(fetchWithRetry(url, controller)).rejects.toMatchObject({name:'AbortError'});
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('does not retry aborted fetches or malformed JSON', async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new DOMException('Aborted','AbortError'))
    .mockResolvedValueOnce(new Response('not json'));
  vi.stubGlobal('fetch',fetcher);
  await expect(fetchWithRetry(url)).rejects.toMatchObject({name:'AbortError'});
  await expect(fetchJsonWithRetry(url)).rejects.toMatchObject({name:'SyntaxError'});
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it('aborts a stalled GET and eventually recovers within the same retry budget',async()=>{
  const fetcher=vi.fn().mockImplementationOnce((_url,init:RequestInit)=>new Promise((_,reject)=>{
    init.signal!.addEventListener('abort',()=>reject(init.signal!.reason),{once:true});
  })).mockResolvedValueOnce(new Response('42'));
  vi.stubGlobal('fetch',fetcher);
  const request=fetchJsonWithRetry(url);
  await vi.advanceTimersByTimeAsync(12_000);
  expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(400);
  await expect(request).resolves.toBe(42);expect(fetcher).toHaveBeenCalledTimes(2);
});
