import { describe, expect, it } from 'vite-plus/test';

import { toLrc, youtubeVideoId } from './youtube';

describe('toLrc', () => {
  it('converts millisecond cue times to LRC timestamps', () => {
    expect(
      toLrc([
        { text: 'first line', startTime: 1_000 },
        { text: 'second line', startTime: 65_400 },
      ]),
    ).toBe('[00:01.00]first line\n[01:05.40]second line');
  });

  it('drops unusable cue times instead of writing [NaN:00NaN]', () => {
    expect(toLrc([{ text: 'timed out', startTime: Number.NaN }])).toBeNull();
    expect(
      toLrc([
        { text: 'bad line', startTime: Number.NaN },
        { text: 'good line', startTime: 2_000 },
      ]),
    ).toBe('[00:02.00]good line');
  });
});

describe('youtubeVideoId', () => {
  it('extracts the video id from a streamed local track id', () => {
    expect(youtubeVideoId('youtube:PWgvGjAhvIw')).toBe('PWgvGjAhvIw');
    expect(youtubeVideoId('local-1')).toBeNull();
  });
});
