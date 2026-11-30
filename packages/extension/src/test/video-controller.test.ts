/**
 * @vitest-environment happy-dom
 * @vitest-environment-options {"url": "https://www.netflix.com/watch/81170259"}
 *
 * Behavior-pinning tests for the video subtitle controller.
 *
 * These drive the controller only through its public surface — start(),
 * window events, and clicks on its own settings UI — and assert on DOM
 * output. They exist so refactors can prove the render pipeline's
 * input/output is unchanged.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { VideoController } from '../lib/video/video-controller';
import type { SubtitleCue, VideoService } from '../lib/video/types';
import type { Settings } from '../data/settings';
import {
  loadOverlayPreferences,
  overlayPreferenceKey,
  saveOverlayPreference,
  type OverlayPreferences,
} from '../lib/video/overlay-preferences';

const OVERLAY_FIELDS: (keyof OverlayPreferences)[] = [
  'subFontSize',
  'nativeSubtitleFontSize',
  'showNativeDoubled',
  'nativeLanguage',
  'showBackground',
  'showTransliteration',
  'autoPause',
  'showProgressBar',
  'showRightPanel',
];

/** Forget every stored player-menu setting */
async function clearOverlayPreferences() {
  await chrome.storage.local.set({
    videoOverlay: undefined, // the pre-release single-object format
    ...Object.fromEntries(OVERLAY_FIELDS.map((field) => [overlayPreferenceKey(field), undefined])),
  });
}

const ZH_CUES: SubtitleCue[] = [
  { start: 0, end: 5, text: '我只要汪星人' },
  { start: 6, end: 9, text: '挡我者死' },
];
const EN_CUES: SubtitleCue[] = [
  { start: 0, end: 5, text: 'I only want the dog-star leader' },
];

function makeService(overrides: Partial<VideoService> = {}): VideoService {
  return {
    init: () => {},
    getSubs: vi.fn(async (lang: string) => {
      if (lang.startsWith('zh')) return ZH_CUES;
      if (lang.startsWith('en')) return EN_CUES;
      return [];
    }),
    findVideo: () => document.querySelector('video'),
    getAvailableLanguages: () => ['zh-Hans', 'en'],
    ...overrides,
  };
}

const SETTINGS: Settings = { id: 1, targetLanguage: 'zh' };

function makeController(service: VideoService): VideoController {
  return new VideoController(service, SETTINGS, {
    lookup: vi.fn(async () => null),
    showPopup: vi.fn(),
    removePopup: vi.fn(),
    precacheSubtitle: vi.fn(() => Promise.resolve()),
    getTransliterationForText: vi.fn(() => new Map<number, string>()),
  });
}

/** Poll until `cond` is truthy or `ms` elapses (lets rAF/microtasks run). */
async function waitFor(cond: () => boolean, ms = 1000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (cond()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return cond();
}

function dispatchSubtitleChange(language: string) {
  window.dispatchEvent(
    new CustomEvent('inkahsubsSubtitlesChanged', { detail: { language } }),
  );
}

/** Find a settings toggle row by its label text and click it. */
function clickToggle(label: string) {
  const rows = document.querySelectorAll('.inkahsubs-label');
  for (const row of rows) {
    if (row.textContent?.includes(label)) {
      (row.querySelector('.toggle') as HTMLElement).click();
      return;
    }
  }
  throw new Error(`Toggle not found: ${label}`);
}

/** Read a settings toggle's on/off state by its label text. */
function toggleState(label: string): boolean {
  const rows = document.querySelectorAll('.inkahsubs-label');
  for (const row of rows) {
    if (row.textContent?.includes(label)) {
      return (row.querySelector('input') as HTMLInputElement).checked;
    }
  }
  throw new Error(`Toggle not found: ${label}`);
}

/** Find a size stepper row by its label text. */
function stepperRow(label: string): HTMLElement {
  const row = [...document.querySelectorAll('.inkahsubs-settings__item')].find(
    (item) => item.querySelector('.-plus') && item.textContent?.includes(label),
  );
  if (!row) throw new Error(`Stepper not found: ${label}`);
  return row as HTMLElement;
}

const NETFLIX_PAGE = `
  <div class="watch-video">
    <video></video>
    <div class="controls">
      <div class="wrapper">
        <button data-uia="control-fullscreen-enter"></button>
      </div>
    </div>
  </div>`;

describe('VideoController (Netflix DOM)', () => {
  let controller: VideoController;

  beforeEach(async () => {
    // Menu settings are stored now — start every test from the defaults
    await clearOverlayPreferences();
    document.documentElement.className = '';
    document.body.innerHTML = NETFLIX_PAGE;
  });

  afterEach(() => {
    controller?.stop();
    document.body.innerHTML = '';
  });

  it('mounts the overlay and renders tokenized subtitle words with background', async () => {
    controller = makeController(makeService());
    await controller.start();
    dispatchSubtitleChange('zh-Hans');

    expect(await waitFor(() => !!document.getElementById('inkahsubs'))).toBe(true);
    expect(
      document.documentElement.classList.contains('inkahsubs-enable'),
    ).toBe(true);
    expect(
      document.documentElement.classList.contains('inkahsubs-active'),
    ).toBe(true);

    // The rAF tick renders the cue active at currentTime 0
    expect(
      await waitFor(
        () => document.querySelectorAll('#inkahsubs .inkahsubs-word').length > 0,
      ),
    ).toBe(true);

    // Character-by-character tokenization for zh
    const words = document.querySelectorAll('#inkahsubs .inkahsubs-word');
    expect(words.length).toBe('我只要汪星人'.length);
    expect(words[0].textContent).toBe('我');

    // Subtitle background class applied by default
    expect(
      document.querySelector(
        '#inkahsubs .inkahsubs-subtitles__sub.inkahsubs-show-subtitles-background',
      ),
    ).not.toBeNull();
  });

  it('does NOT set inkahsubs-active when no cues are available (native subs fail-safe)', async () => {
    controller = makeController(
      makeService({ getSubs: vi.fn(async () => []) }),
    );
    await controller.start();
    dispatchSubtitleChange('zh-Hans');

    await new Promise((r) => setTimeout(r, 100));
    expect(
      document.documentElement.classList.contains('inkahsubs-active'),
    ).toBe(false);
    // Enabled (extension on) but not active (nothing rendering) —
    // native subtitle hiding CSS requires BOTH classes
    expect(
      document.documentElement.classList.contains('inkahsubs-enable'),
    ).toBe(true);
  });

  it('mounts into a video ancestor when Netflix renames the container class', async () => {
    document.body.innerHTML = `
      <div class="totally-new-netflix-container">
        <div><video></video></div>
      </div>`;
    controller = makeController(makeService());
    await controller.start();
    dispatchSubtitleChange('zh-Hans');

    expect(await waitFor(() => !!document.getElementById('inkahsubs'))).toBe(true);
  });

  it('renders the native-language line dynamically when double subtitles are toggled on', async () => {
    controller = makeController(makeService());
    await controller.start();
    dispatchSubtitleChange('zh-Hans');
    await waitFor(
      () => document.querySelectorAll('#inkahsubs .inkahsubs-word').length > 0,
    );

    expect(document.querySelector('.inkahsubs-native-line')).toBeNull();

    clickToggle('Show double subtitles');

    expect(
      await waitFor(() => !!document.querySelector('.inkahsubs-native-line')),
    ).toBe(true);
    expect(
      document.querySelector('.inkahsubs-native-line')!.textContent,
    ).toContain('I only want the dog-star leader');
  });

  it('re-mounts the right panel after the host page rebuilds its DOM (SPA)', async () => {
    controller = makeController(makeService());
    await controller.start();
    dispatchSubtitleChange('zh-Hans');
    await waitFor(() => !!document.getElementById('inkahsubs'));

    clickToggle('Show right panel');
    expect(
      await waitFor(() => !!document.getElementById('inRightPanel')),
    ).toBe(true);

    // Simulate the SPA destroying the panel's parent DOM
    document.getElementById('inRightPanel')!.remove();

    clickToggle('Show right panel'); // off
    clickToggle('Show right panel'); // on again
    expect(
      await waitFor(() => {
        const panel = document.getElementById('inRightPanel');
        return !!panel && panel.isConnected;
      }),
    ).toBe(true);
  });

  describe('double subtitles as the study line (English primary, Chinese double)', () => {
    // Conor's setup when the Chinese timing is off: English primary, Chinese
    // double subtitles. The English line is on screen 10.0–12.5 s.
    const ENGLISH: SubtitleCue[] = [
      { start: 10.0, end: 12.5, text: 'Your recommendation was excellent.' },
    ];
    const CHINESE: SubtitleCue[] = [
      { start: 8.0, end: 10.2, text: '样式倒是挺别致的' },
      { start: 10.3, end: 11.8, text: '你荐得好' },
      { start: 11.9, end: 14.0, text: '这张氏银匠的手艺' },
    ];
    let pauseClicks = 0;

    function englishPrimaryService(): VideoService {
      return makeService({
        getSubs: vi.fn(async (lang: string) => {
          if (lang === 'en') return ENGLISH;
          if (lang === 'zh-Hans') return CHINESE;
          return [];
        }),
      });
    }

    async function startAtEleven() {
      const video = document.querySelector('video')!;
      Object.defineProperty(video, 'currentTime', { value: 11, configurable: true });
      Object.defineProperty(video, 'paused', { get: () => false, configurable: true });
      const pauseButton = document.createElement('button');
      pauseButton.dataset.uia = 'control-play-pause-pause';
      pauseButton.addEventListener('click', () => { pauseClicks++; });
      document.querySelector('.watch-video')!.appendChild(pauseButton);
      pauseClicks = 0;

      // Stored from an earlier visit: double subtitles on, in Chinese
      await saveOverlayPreference({ showNativeDoubled: true, nativeLanguage: 'zh-Hans' });
      controller = makeController(englishPrimaryService());
      await controller.start();
      dispatchSubtitleChange('en');
      expect(
        await waitFor(() => !!document.querySelector('.inkahsubs-native-line')),
      ).toBe(true);
    }

    const nativeLine = () =>
      document.querySelector('.inkahsubs-native-line') as HTMLElement;
    const primaryLine = () =>
      document.querySelector(
        '#inkahsubs .inkahsubs-subtitles__sub:not(.inkahsubs-native-line)',
      ) as HTMLElement;

    it('shows only the Chinese cue matching the English line', async () => {
      await startAtEleven();
      expect(nativeLine().textContent).toBe('你荐得好');
    });

    it('renders the Chinese double line as hoverable words and marks it as the study line', async () => {
      await startAtEleven();
      const words = nativeLine().querySelectorAll('.inkahsubs-word');
      expect([...words].map((w) => w.textContent)).toEqual(['你', '荐', '得', '好']);
      expect(nativeLine().classList.contains('inkahsubs-study-line')).toBe(true);
      expect(primaryLine().classList.contains('inkahsubs-study-line')).toBe(false);
    });

    it('auto-pauses on the Chinese double line, not on the English primary', async () => {
      await startAtEleven();
      primaryLine()
        .querySelector('.inkahsubs-word')!
        .dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      expect(pauseClicks).toBe(0);

      nativeLine()
        .querySelector('.inkahsubs-word')!
        .dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      expect(pauseClicks).toBe(1);
    });

    it('sizes the double line on its own control and remembers it', async () => {
      await startAtEleven();
      const primarySize = primaryLine().parentElement!.style.fontSize;
      const doubleSize = parseInt(nativeLine().style.fontSize, 10);

      const row = [...document.querySelectorAll('.inkahsubs-settings__item')].find(
        (item) => item.textContent?.includes('Double subtitles size'),
      )!;
      (row.querySelector('.-plus') as HTMLElement).click();

      expect(
        await waitFor(() => parseInt(nativeLine()?.style.fontSize ?? '0', 10) > doubleSize),
      ).toBe(true);
      expect(primaryLine().parentElement!.style.fontSize).toBe(primarySize);
      expect(row.textContent).toContain('75%');

      expect((await loadOverlayPreferences()).nativeSubtitleFontSize).toBe(75);
    });
  });

  it('remembers every player-menu setting except Enable on the next video', async () => {
    const TOGGLES = [
      'Show double subtitles',
      'Show transliteration',
      'Auto pause when hovering subtitles',
      'Show progress bar',
      'Show right panel',
      'Subtitles background',
    ];
    const menuReady = () =>
      waitFor(() => !!document.querySelector('#inkah-native-lang-select option'));

    controller = makeController(makeService());
    await controller.start();
    dispatchSubtitleChange('zh-Hans');
    expect(await menuReady()).toBe(true);

    // Flip every toggle away from its default and move both sizes
    const chosen = new Map<string, boolean>();
    for (const label of TOGGLES) {
      const before = toggleState(label);
      clickToggle(label);
      expect(toggleState(label), label).toBe(!before);
      chosen.set(label, !before);
    }
    (stepperRow('Subtitles size').querySelector('.-plus') as HTMLElement).click();
    (stepperRow('Double subtitles size').querySelector('.-minus') as HTMLElement).click();
    const select = document.getElementById('inkah-native-lang-select') as HTMLSelectElement;
    select.value = 'zh-Hans';
    select.dispatchEvent(new Event('change'));
    clickToggle('Enable'); // off, for this page only
    await new Promise((r) => setTimeout(r, 20)); // let the queued saves land

    // Next video, fresh page
    controller.stop();
    document.documentElement.className = '';
    document.body.innerHTML = NETFLIX_PAGE;
    controller = makeController(makeService());
    await controller.start();
    dispatchSubtitleChange('zh-Hans');
    expect(await menuReady()).toBe(true);

    for (const label of TOGGLES) {
      expect(toggleState(label), label).toBe(chosen.get(label));
    }
    expect(stepperRow('Subtitles size').textContent).toContain('115%');
    expect(stepperRow('Double subtitles size').textContent).toContain('65%');
    expect(
      (document.getElementById('inkah-native-lang-select') as HTMLSelectElement).value,
    ).toBe('zh-Hans');
    // Enable comes back on, so subtitles are never silently hidden
    expect(toggleState('Enable')).toBe(true);
  });

  it('a tab opened earlier keeps the settings another tab changed since', async () => {
    const storedPrefs = () => loadOverlayPreferences();

    // Tab A opens with the defaults
    controller = makeController(makeService());
    await controller.start();
    expect(await waitFor(() => !!document.querySelector('.inkahsubs-settings'))).toBe(true);
    const pageA = document.querySelector('.watch-video')!;

    // Tab B opens next and turns double subtitles on
    document.body.innerHTML = NETFLIX_PAGE;
    const tabB = makeController(makeService());
    try {
      await tabB.start();
      expect(await waitFor(() => !!document.querySelector('.inkahsubs-settings'))).toBe(true);
      clickToggle('Show double subtitles');
      await new Promise((r) => setTimeout(r, 20));
      expect((await storedPrefs()).showNativeDoubled).toBe(true);
    } finally {
      tabB.stop();
    }

    // Back in tab A, which still holds its old snapshot, the size changes
    document.body.replaceChildren(pageA);
    (stepperRow('Double subtitles size').querySelector('.-plus') as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 20));

    const stored = await storedPrefs();
    expect(stored.nativeSubtitleFontSize).toBe(75);
    expect(stored.showNativeDoubled).toBe(true); // tab B's change survives
  });

  it('keeps the subtitle lines in place once their pinyin is ready', async () => {
    await saveOverlayPreference({
      showNativeDoubled: true,
      showTransliteration: true,
      nativeLanguage: 'en',
    });
    controller = new VideoController(makeService(), SETTINGS, {
      lookup: vi.fn(async () => null),
      showPopup: vi.fn(),
      removePopup: vi.fn(),
      // Everything is cached already, so this resolves at once every time
      precacheSubtitle: vi.fn(() => Promise.resolve()),
      getTransliterationForText: vi.fn((text: string) =>
        text.startsWith('我')
          ? new Map([[0, 'wǒ'], [1, 'zhǐ']])
          : new Map<number, string>(),
      ),
    });
    await controller.start();
    dispatchSubtitleChange('zh-Hans');
    expect(await waitFor(() => !!document.querySelector('#inkahsubs rt'))).toBe(true);
    expect(document.querySelector('.inkahsubs-native-line')).not.toBeNull();

    // Over many animation frames, nothing about the cue or pinyin changes,
    // so the lines must not be rebuilt
    const wrapper = document.querySelector('#inkahsubs .inkahsubs-subtitles');
    await new Promise((r) => setTimeout(r, 150));
    expect(document.querySelector('#inkahsubs .inkahsubs-subtitles')).toBe(wrapper);
  });

  it('takes its settings menu down on stop() and never puts it back', async () => {
    controller = makeController(makeService());
    await controller.start();
    dispatchSubtitleChange('zh-Hans');
    expect(await waitFor(() => !!document.querySelector('.inkahsubs-settings'))).toBe(true);

    controller.stop();
    expect(document.querySelector('.inkahsubs-settings')).toBeNull();

    // The player keeps changing after stop (Netflix rebuilds its controls);
    // a stopped controller must not re-mount its menu
    document.querySelector('.controls')!.appendChild(document.createElement('div'));
    document.querySelector('video')!.setAttribute('data-state', 'playing');
    await new Promise((r) => setTimeout(r, 50));
    expect(document.querySelector('.inkahsubs-settings')).toBeNull();
  });

  it('clears enable/active classes on stop()', async () => {
    controller = makeController(makeService());
    await controller.start();
    dispatchSubtitleChange('zh-Hans');
    await waitFor(() =>
      document.documentElement.classList.contains('inkahsubs-active'),
    );

    controller.stop();
    expect(
      document.documentElement.classList.contains('inkahsubs-enable'),
    ).toBe(false);
    expect(
      document.documentElement.classList.contains('inkahsubs-active'),
    ).toBe(false);
  });
});
