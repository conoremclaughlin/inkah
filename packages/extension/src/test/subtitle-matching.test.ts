/**
 * @vitest-environment happy-dom
 *
 * Which double-subtitle cues belong under the primary line on screen.
 * The old rule took every secondary cue within ±2 s of the primary cue, so a
 * single English line showed two or three neighbouring Chinese lines.
 */
import { describe, it, expect } from 'vitest';
import {
  getNativeSubsForTimeRange,
  hasTargetLanguageText,
} from '../lib/video/subtitle-utilities';
import type { SubtitleCue } from '../lib/video/types';

const texts = (cues: SubtitleCue[]) => cues.map((cue) => cue.text);

describe('getNativeSubsForTimeRange', () => {
  it('shows only the cue that matches the primary line, not its neighbours', () => {
    // The Netflix case Conor hit: one English line, three Chinese cues around it
    const chinese: SubtitleCue[] = [
      { start: 8.0, end: 10.2, text: '样式倒是挺别致的' },
      { start: 10.3, end: 11.8, text: '你荐得好' },
      { start: 11.9, end: 14.0, text: '这张氏银匠的手艺' },
    ];
    // "Your recommendation was excellent." on screen from 10.0 to 12.5
    expect(texts(getNativeSubsForTimeRange(chinese, 10.0, 12.5))).toEqual([
      '你荐得好',
    ]);
  });

  it('gathers both halves when the secondary track splits one primary line in two', () => {
    const secondary: SubtitleCue[] = [
      { start: 0, end: 3, text: 'first half' },
      { start: 3, end: 6, text: 'second half' },
      { start: 6.2, end: 9, text: 'next line' },
    ];
    expect(texts(getNativeSubsForTimeRange(secondary, 0, 6))).toEqual([
      'first half',
      'second half',
    ]);
  });

  it('keeps one long secondary cue under each primary line it spans', () => {
    const secondary: SubtitleCue[] = [{ start: 0, end: 6, text: 'long line' }];
    expect(texts(getNativeSubsForTimeRange(secondary, 0, 2.9))).toEqual([
      'long line',
    ]);
    expect(texts(getNativeSubsForTimeRange(secondary, 3.1, 6))).toEqual([
      'long line',
    ]);
  });

  it('falls back to the best-overlapping cue when the tracks are offset', () => {
    // The secondary track runs early: its midpoint lands before the primary
    const secondary: SubtitleCue[] = [
      { start: 8.6, end: 10.8, text: 'early' },
      { start: 12.3, end: 14, text: 'later' },
    ];
    expect(texts(getNativeSubsForTimeRange(secondary, 10, 12))).toEqual([
      'early',
    ]);
  });

  it('shows nothing when a neighbour only grazes the primary line', () => {
    const secondary: SubtitleCue[] = [
      { start: 7, end: 10.3, text: 'previous line' },
    ];
    expect(getNativeSubsForTimeRange(secondary, 10, 12)).toEqual([]);
  });
});

describe('hasTargetLanguageText', () => {
  it('detects the study language on a line', () => {
    expect(hasTargetLanguageText('你荐得好', 'zh')).toBe(true);
    expect(hasTargetLanguageText('Your recommendation was excellent.', 'zh')).toBe(false);
    expect(hasTargetLanguageText('추천 고마워요', 'ko')).toBe(true);
    expect(hasTargetLanguageText('Thanks!', 'ko')).toBe(false);
  });
});
