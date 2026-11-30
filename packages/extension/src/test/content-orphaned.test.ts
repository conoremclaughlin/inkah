/**
 * @vitest-environment happy-dom
 * @vitest-environment-options {"url": "https://www.youtube.com/watch?v=abc"}
 *
 * When the extension is reloaded or updated, Chrome leaves the old content
 * script running in every open tab but cuts it off from the extension, and
 * doesn't inject the new version. Hover then went dead on the whole tab
 * with no hint why (reported on YouTube comments).
 *
 * These pin the stand-down:
 * 1. An ordinary keepalive disconnect (worker restart) reconnects and hover
 *    keeps working
 * 2. Once the extension is gone, whether noticed by the keepalive port or by
 *    a failed lookup, the old copy drops its listeners and says once, on the
 *    next hover over study-language text, to refresh the page
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

const SETTINGS = {
  id: 1,
  targetLanguage: 'zh',
  hoverKey: 'noKey',
  isEnabled: true,
  lookUpDelay: 0,
  isDarkModeOn: false,
};

const WO_DEFINITION = {
  word: { traditional: '我', simplified: '我' },
  transliteration: { pinyin: 'wo3' },
  definitions: ['I; me'],
} as unknown as WordDefinitions;

const runtime = chrome.runtime as unknown as Record<string, unknown>;
const disconnectListeners: Array<() => void> = [];
let connectCalls = 0;
let searchCalls = 0;
// When set, search/text answers wait for it: a lookup still in flight
let lookupGate: Promise<void> | null = null;

async function settle(ms = 40) {
  await new Promise((r) => setTimeout(r, ms));
}

/** Put Chinese text on the page and aim the caret hit-test at its start */
function showChineseText() {
  document.body.innerHTML = '<p id="text">我们走吧</p>';
  const node = document.getElementById('text')!.firstChild!;
  (document as unknown as Record<string, unknown>).caretRangeFromPoint = () => {
    const r = document.createRange();
    r.setStart(node, 0);
    r.setEnd(node, 0);
    return r;
  };
}

function hover() {
  document.getElementById('text')!.dispatchEvent(
    new MouseEvent('mousemove', { bubbles: true, clientX: 50, clientY: 50 }),
  );
}

/** Simulate the extension being reloaded under the tab */
function loseExtension() {
  delete runtime.id;
}

async function startContentScript() {
  const mod = await import('../entrypoints/content');
  await (mod.default as unknown as { main: () => Promise<void> }).main();
}

beforeAll(() => {
  (globalThis as unknown as Record<string, unknown>).defineContentScript = (
    def: { main: () => Promise<void> },
  ) => def;

  runtime.connect = () => {
    connectCalls++;
    return {
      onDisconnect: {
        addListener: (fn: () => void) => disconnectListeners.push(fn),
      },
    };
  };
  runtime.sendMessage = vi.fn(async (message: { type: string }) => {
    // A cut-off content script throws on every message to the extension
    if (!runtime.id) throw new Error('Extension context invalidated.');
    switch (message.type) {
      case 'settings/get':
        return { data: SETTINGS };
      case 'search/text':
        searchCalls++;
        if (lookupGate) await lookupGate;
        return { data: [WO_DEFINITION] };
      default:
        return { data: null };
    }
  });
});

afterAll(() => {
  runtime.id = 'test-id';
  lookupGate = null;
});

/** Hold lookups until the returned function is called */
function holdLookups(): () => void {
  let release!: () => void;
  lookupGate = new Promise<void>((resolve) => { release = resolve; });
  return () => {
    lookupGate = null;
    release();
  };
}

describe('content script after an extension reload (noticed by the keepalive port)', () => {
  beforeAll(async () => {
    runtime.id = 'test-id';
    await startContentScript();
  });

  it('reconnects after an ordinary disconnect and hover keeps working', async () => {
    const before = connectCalls;
    disconnectListeners.at(-1)!();
    await settle(600);
    expect(connectCalls).toBe(before + 1);

    showChineseText();
    hover();
    await settle();
    expect(document.getElementById('inkah-popup')).not.toBeNull();
    expect(document.getElementById('inkah-refresh-notice')).toBeNull();
    // The YouTube overlay is running
    expect(document.documentElement.classList.contains('inkahsubs-enable')).toBe(true);
  });

  it('stands down and says once to refresh when the extension is gone', async () => {
    document.getElementById('inkah-popup')?.remove();
    const connectsBefore = connectCalls;
    loseExtension();
    disconnectListeners.at(-1)!();
    await settle(600);
    // No reconnect loop against a dead extension
    expect(connectCalls).toBe(connectsBefore);
    // The overlay is taken down, so YouTube's own captions come back
    expect(document.documentElement.classList.contains('inkahsubs-enable')).toBe(false);

    const searchesBefore = searchCalls;
    showChineseText();
    hover();
    await settle();
    expect(document.getElementById('inkah-popup')).toBeNull();
    expect(document.getElementById('inkah-refresh-notice')?.textContent).toContain(
      'Refresh this page',
    );
    // The hover listener is gone: no lookup was even attempted
    expect(searchCalls).toBe(searchesBefore);

    // Once per page: after it's dismissed, further hovers show nothing
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(document.getElementById('inkah-refresh-notice')).toBeNull();
    hover();
    await settle();
    expect(document.getElementById('inkah-refresh-notice')).toBeNull();
  });
});

describe('content script after an extension reload (noticed by a failed lookup)', () => {
  beforeAll(async () => {
    runtime.id = 'test-id';
    await startContentScript();
  });

  it('stands down when a hover lookup fails because the extension is gone', async () => {
    showChineseText();
    loseExtension();
    hover(); // this lookup throws: the extension is gone
    await settle();
    expect(document.getElementById('inkah-popup')).toBeNull();
    expect(document.getElementById('inkah-refresh-notice')).toBeNull();

    hover(); // the next hover gets the notice
    await settle();
    expect(document.getElementById('inkah-refresh-notice')).not.toBeNull();
  });
});

describe('content script after an extension reload (a hover lookup still in flight)', () => {
  beforeAll(async () => {
    runtime.id = 'test-id';
    await startContentScript();
  });

  it('does not open a popup when the lookup answers after it stood down', async () => {
    const release = holdLookups();
    const searchesBefore = searchCalls;
    showChineseText();
    hover();
    await settle();
    expect(searchCalls).toBe(searchesBefore + 1); // waiting for its answer

    loseExtension();
    disconnectListeners.at(-1)!();
    release();
    await settle();
    expect(document.getElementById('inkah-popup')).toBeNull();
  });
});

describe('content script after an extension reload (a selection lookup still in flight)', () => {
  beforeAll(async () => {
    runtime.id = 'test-id';
    await startContentScript();
  });

  it('does not open a popup when the lookup answers after it stood down', async () => {
    const release = holdLookups();
    const searchesBefore = searchCalls;
    showChineseText();
    const range = document.createRange();
    range.selectNodeContents(document.getElementById('text')!);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    document.getElementById('text')!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    await settle();
    expect(searchCalls).toBe(searchesBefore + 1); // waiting for its answer

    loseExtension();
    disconnectListeners.at(-1)!();
    release();
    await settle();
    expect(document.getElementById('inkah-popup')).toBeNull();
    window.getSelection()!.removeAllRanges();
  });
});
