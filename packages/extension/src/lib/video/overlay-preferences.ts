/**
 * Settings from the Inkah menu inside the Netflix/YouTube player, kept in
 * chrome.storage.local so they survive reloads and new videos. Each setting
 * has its own key (`videoOverlay.<field>`): a write never reads first, so
 * two tabs changing different settings at once can't overwrite each other.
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

const KEY_PREFIX = 'videoOverlay.';
// Pre-release 2.0.3 builds stored every setting in one object under this
// key. It is still read, under the per-setting keys, so settings saved by
// those builds carry over.
const LEGACY_KEY = 'videoOverlay';

const NUMBER_FIELDS = ['subFontSize', 'nativeSubtitleFontSize'] as const;
const BOOLEAN_FIELDS = [
  'showNativeDoubled',
  'showBackground',
  'showTransliteration',
  'autoPause',
  'showProgressBar',
  'showRightPanel',
] as const;
const ALL_FIELDS = [...NUMBER_FIELDS, ...BOOLEAN_FIELDS, 'nativeLanguage'] as const;

/** The storage key of one setting */
export function overlayPreferenceKey(field: keyof OverlayPreferences): string {
  return KEY_PREFIX + field;
}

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
    const result = await chrome.storage.local.get([
      LEGACY_KEY,
      ...ALL_FIELDS.map((field) => overlayPreferenceKey(field)),
    ]);
    const legacy = result[LEGACY_KEY];
    const raw: Record<string, unknown> =
      legacy && typeof legacy === 'object' ? { ...(legacy as Record<string, unknown>) } : {};
    for (const field of ALL_FIELDS) {
      const value = result[overlayPreferenceKey(field)];
      if (value !== undefined) raw[field] = value;
    }
    return parseOverlayPreferences(raw);
  } catch {
    // Extension context gone or storage unavailable — use defaults
    return {};
  }
}

/** Store the settings in `patch`, each under its own key */
export async function saveOverlayPreference(
  patch: Partial<OverlayPreferences>,
): Promise<void> {
  const items: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(patch)) {
    items[overlayPreferenceKey(field as keyof OverlayPreferences)] = value;
  }
  try {
    await chrome.storage.local.set(items);
  } catch {
    // Not fatal: the setting still applies for this page
  }
}
