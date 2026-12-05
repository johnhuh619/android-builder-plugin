import { describe, expect, it } from 'vitest';
import { buildLongPressArgs, buildScreenrecordArgs } from '../src/tools/handlers.js';

describe('screen recording and long press arguments', () => {
  it('bounds screenrecord to the requested time limit', () => {
    expect(buildScreenrecordArgs('emulator-5554', '/sdcard/rec.mp4', 12)).toEqual([
      '-s',
      'emulator-5554',
      'shell',
      'screenrecord',
      '--time-limit',
      '12',
      '/sdcard/rec.mp4'
    ]);
  });

  it('long-presses as a zero-distance swipe with the hold duration', () => {
    expect(buildLongPressArgs('emulator-5554', 40, 80, 900)).toEqual([
      '-s',
      'emulator-5554',
      'shell',
      'input',
      'swipe',
      '40',
      '80',
      '40',
      '80',
      '900'
    ]);
  });
});
