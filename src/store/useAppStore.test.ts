import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { window.history.replaceState(null,'','/'); });

it.each([
  ['?project=1960&view=street5_eye','base_2019','walk'],
  ['?project=1960&plan=sheves','sheves_2026','fly'],
] as const)('hydrates scenario and pace independently of project scope from %s', async (search, scenario, pace) => {
  window.history.replaceState(null,'',search);
  vi.resetModules();
  const { useAppStore } = await import('./useAppStore');
  expect(useAppStore.getState()).toMatchObject({activeProject:'1960', planMode:scenario, travelPace:pace});
  useAppStore.getState().setActiveProject('both',true);
  expect(useAppStore.getState()).toMatchObject({activeProject:'both', planMode:scenario, travelPace:'fly'});
});
