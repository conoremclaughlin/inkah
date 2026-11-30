/**
 * Settings from the Inkah menu inside the Netflix/YouTube player, kept in
 * chrome.storage.local under one key so they survive reloads and new videos.
 *
 * "Enable" is deliberately not stored: it is a per-page off switch, and a
 * stored "off" would silently hide subtitles on every later video.
 */
export interface OverlayPreferences {
  /** Primary subtitle size, percent */
  subFontSize: number;
  /** Double (secondary) subtitle size, percent, same scale as subFontSize */
  nativeSubtitleFontSize: number;
  showNativeDoubled: boolean;
  nativeLanguage: string;
  showBackground: boolean;
  showTransliteration: boolean;
  autoPause: boolean;
  showProgressBar: boolean;
  showRightPanel: boolean;
}

const STORAGE_KEY = 'videoOverlay';

const NUMBER_FIELDS = ['subFontSize', 'nativeSubtitleFontSize'] as const;
const BOOLEAN_FIELDS = [
  'showNativeDoubled',
  'showBackground',
  'showTransliteration',
  'autoPause',
  'showProgressBar',
  'showRightPanel',
] as const;

/** Keep only well-typed fields, so a malformed stored value can't break rendering */
export function parseOverlayPreferences(
  raw: unknown,
): Partial<OverlayPreferences> {
  if (!raw || typeof raw !== 'object') return {};
  const source = raw as Record<string, unknown>;
  const parsed: Partial<OverlayPreferences> = {};
  for (const field of NUMBER_FIELDS) {
    const value = source[field];
    if (typeof value === 'number' && Number.isFinite(value)) {
      parsed[field] = value;
    }
  }
  for (const field of BOOLEAN_FIELDS) {
    const value = source[field];
    if (typeof value === 'boolean') parsed[field] = value;
  }
  if (typeof source.nativeLanguage === 'string' && source.nativeLanguage) {
    parsed.nativeLanguage = source.nativeLanguage;
  }
  return parsed;
}

export async function loadOverlayPreferences(): Promise<
  Partial<OverlayPreferences>
> {
  try {
    const result = await chrome.storage.local.get([STORAGE_KEY]);
    return parseOverlayPreferences(result[STORAGE_KEY]);
  } catch {
    // Extension context gone or storage unavailable — use defaults
    return {};
  }
}

// One write at a time from this page, each reading the latest stored value,
// so quick successive changes can't drop one another
let writeQueue: Promise<void> = Promise.resolve();

/**
 * Merge one changed setting into what's stored. Writing a whole snapshot
 * would let a tab opened earlier overwrite settings changed in another tab.
 */
export function saveOverlayPreference(
  patch: Partial<OverlayPreferences>,
): Promise<void> {
  writeQueue = writeQueue.then(async () => {
    try {
      const result = await chrome.storage.local.get([STORAGE_KEY]);
      const stored = parseOverlayPreferences(result[STORAGE_KEY]);
      await chrome.storage.local.set({
        [STORAGE_KEY]: { ...stored, ...patch },
      });
    } catch {
      // Not fatal: the setting still applies for this page
    }
  });
  return writeQueue;
}
