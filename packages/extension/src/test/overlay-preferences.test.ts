/**
 * Player-menu settings are shared by every Netflix/YouTube tab, and each
 * tab's content script has its own copy of this module. Two tabs changing
 * different settings at the same moment must not overwrite each other.
 */
import { it, expect, vi } from 'vitest';

it('keeps both settings when two tabs save different ones at the same moment', async () => {
  const tabA = await import('../lib/video/overlay-preferences');
  vi.resetModules();
  const tabB = await import('../lib/video/overlay-preferences');
  expect(tabA.saveOverlayPreference).not.toBe(tabB.saveOverlayPreference);

  // Hold the first two storage reads until both have started, so any
  // read-then-write in the two tabs overlaps
  let reads = 0;
  let releaseReads!: () => void;
  const bothReading = new Promise<void>((resolve) => { releaseReads = resolve; });
  const realGet = chrome.storage.local.get.bind(chrome.storage.local);
  const get = vi
    .spyOn(chrome.storage.local, 'get')
    .mockImplementation((async (keys: string[]) => {
      const snapshot = await realGet(keys);
      reads++;
      if (reads === 2) releaseReads();
      if (reads <= 2) await bothReading;
      return snapshot;
    }) as typeof chrome.storage.local.get);
  try {
    await Promise.all([
      tabA.saveOverlayPreference({ showNativeDoubled: true }),
      tabB.saveOverlayPreference({ nativeSubtitleFontSize: 75 }),
    ]);
  } finally {
    get.mockRestore();
  }

  expect(await tabA.loadOverlayPreferences()).toMatchObject({
    showNativeDoubled: true,
    nativeSubtitleFontSize: 75,
  });
});

it('still reads settings saved by pre-release builds, under newer per-setting values', async () => {
  const { loadOverlayPreferences, saveOverlayPreference } = await import(
    '../lib/video/overlay-preferences'
  );
  // The pre-release format: one object under one key
  await chrome.storage.local.set({
    videoOverlay: { showTransliteration: true, subFontSize: 130, autoPause: false },
  });
  await saveOverlayPreference({ subFontSize: 90 });

  expect(await loadOverlayPreferences()).toMatchObject({
    showTransliteration: true,
    autoPause: false,
    subFontSize: 90, // the newer per-setting value wins
  });
});
