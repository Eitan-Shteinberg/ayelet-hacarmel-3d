import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useNearbyDirectory } from './useNearbyDirectory';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('waits for label eligibility, not guide opening, and allows retry after a bad response', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('',{status:503}))
    .mockResolvedValueOnce(new Response('{"items":[]}'));
  vi.stubGlobal('fetch',fetcher);
  const warn = vi.spyOn(console,'warn').mockImplementation(() => {});
  const host = document.createElement('div'), root = createRoot(host);
  function Loader({enabled}:{enabled:boolean}) {
    const {state,retry} = useNearbyDirectory(enabled);
    return h('button',{onClick:retry},state.status);
  }
  try {
    await act(async () => root.render(h(Loader,{enabled:false})));
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () => root.render(h(Loader,{enabled:true})));
    expect(host.textContent).toBe('error'); expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toMatch(/local-wayfinding\.json$/);
    await act(async () => host.querySelector('button')!.click());
    expect(host.textContent).toBe('error'); expect(fetcher).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0][1].message).toContain('503');
    expect(warn.mock.calls[1][1].message).toContain('Invalid local wayfinding directory');
  } finally { act(() => root.unmount()); }
});
