import type { SubtitleCue } from './types';
import { isChineseCharacter } from '../parse-chinese';
import { isKoreanLetter } from '../parse-korean';

/** Strip VTT inline markup from subtitle text */
export function getCleanSubText(text: string): string {
  if (!text) return '';
  const div = document.createElement('div');
  div.innerHTML = text
    .replace(/<\d+:\d+:\d+[.\d]*>/g, '')
    .replace(/<[/]?c[^>]*>/g, '');
  return div.textContent || '';
}

/** Get active subtitles for the current video time */
export function getSubsForCurrentTime(
  cues: SubtitleCue[],
  currentTime: number,
): { activeCues: SubtitleCue[]; firstIndex: number } {
  const activeCues: SubtitleCue[] = [];
  let firstIndex = -1;

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    if (cue.start <= currentTime && currentTime <= cue.end) {
      if (firstIndex === -1) firstIndex = i;
      activeCues.push(cue);
    }
  }

  return { activeCues, firstIndex };
}

/** Smallest overlap, as a share of the shorter span, for the fallback match */
const MIN_FALLBACK_OVERLAP_SHARE = 0.3;

/**
 * Pick the secondary-track cues that belong with the primary cues on screen
 * (the primary range is `start`..`end`, in seconds).
 *
 * A secondary cue belongs when its midpoint falls inside the primary range,
 * so one long primary line can still gather the two short lines it was split
 * into. When the tracks are offset and no midpoint lands inside, the fallback
 * is the single cue with the largest overlap as a share of the shorter of the
 * two spans (not the most seconds of overlap), used only when that share is
 * at least MIN_FALLBACK_OVERLAP_SHARE. Ranking by share keeps a short cue
 * that sits almost entirely inside the line ahead of a long neighbour that
 * merely shares more seconds with it.
 *
 * Neighbours that only graze the range are dropped. The previous ±2 s window
 * pulled two or three neighbouring cues under every primary line.
 */
export function getNativeSubsForTimeRange(
  nativeCues: SubtitleCue[],
  start: number,
  end: number,
): SubtitleCue[] {
  const midpointMatches = nativeCues.filter((cue) => {
    const midpoint = (cue.start + cue.end) / 2;
    return midpoint >= start && midpoint <= end;
  });
  if (midpointMatches.length > 0) return midpointMatches;

  let bestCue: SubtitleCue | null = null;
  let bestShare = 0;
  for (const cue of nativeCues) {
    const overlap = Math.min(cue.end, end) - Math.max(cue.start, start);
    if (overlap <= 0) continue;
    const shorterSpan = Math.min(cue.end - cue.start, end - start);
    const share = shorterSpan > 0 ? overlap / shorterSpan : 0;
    if (share > bestShare) {
      bestCue = cue;
      bestShare = share;
    }
  }
  return bestCue && bestShare >= MIN_FALLBACK_OVERLAP_SHARE ? [bestCue] : [];
}

/** True when the line holds at least one character of the study language */
export function hasTargetLanguageText(
  text: string,
  lang: SupportedLanguages,
): boolean {
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (lang === 'zh' ? isChineseCharacter(code) : isKoreanLetter(code)) {
      return true;
    }
  }
  return false;
}

/** Tokenize subtitle text into hoverable segments based on language */
export function tokenizeSubtitle(
  text: string,
  lang: SupportedLanguages,
): string[] {
  const tokens: string[] = [];
  let i = 0;

  while (i < text.length) {
    const code = text.codePointAt(i)!;
    const isCjk =
      lang === 'zh' ? isChineseCharacter(code) : isKoreanLetter(code);

    if (isCjk) {
      tokens.push(text[i]);
      i++;
    } else if (/\s/.test(text[i])) {
      let ws = '';
      while (i < text.length && /\s/.test(text[i])) {
        ws += text[i];
        i++;
      }
      tokens.push(ws);
    } else {
      let word = '';
      while (i < text.length) {
        const c = text.codePointAt(i)!;
        const nextCjk =
          lang === 'zh' ? isChineseCharacter(c) : isKoreanLetter(c);
        if (/\s/.test(text[i]) || nextCjk) break;
        word += text[i];
        i++;
      }
      if (word) tokens.push(word);
    }
  }

  return tokens;
}

/** Get forward-looking text for dictionary lookup (up to 12 chars) */
export function getLookupText(tokens: string[], fromIndex: number): string {
  let text = '';
  for (let i = fromIndex; i < tokens.length && text.length < 12; i++) {
    text += tokens[i];
  }
  return text;
}

/** Detect if page is Netflix */
export function isNetflix(): boolean {
  return window.location.hostname.includes('netflix.com');
}

/** Detect if page is YouTube */
export function isYouTube(): boolean {
  return window.location.hostname.includes('youtube.com');
}

/** Detect source type from current URL */
export function detectSourceType(): SourceOptions {
  if (isNetflix()) return 'netflix';
  if (isYouTube()) return 'youtube';
  return 'others';
}
