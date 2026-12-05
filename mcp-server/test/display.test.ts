import { describe, expect, it } from 'vitest';
import { mapBrowserPointToDevice, parseWmSize } from '../src/android/display.js';

describe('parseWmSize', () => {
  it('parses physical size output', () => {
    expect(parseWmSize('Physical size: 1080x2400\n')).toEqual({ width: 1080, height: 2400 });
  });

  it('prefers override size when present', () => {
    expect(parseWmSize('Physical size: 1440x3120\nOverride size: 1080x2340\n')).toEqual({
      width: 1080,
      height: 2340
    });
  });

  it('throws on unrecognized output', () => {
    expect(() => parseWmSize('size unavailable')).toThrow('Unable to parse Android display size');
  });
});

describe('mapBrowserPointToDevice', () => {
  it('maps displayed image coordinates to device pixels', () => {
    expect(
      mapBrowserPointToDevice({
        clientX: 150,
        clientY: 240,
        elementLeft: 50,
        elementTop: 40,
        elementWidth: 200,
        elementHeight: 400,
        deviceWidth: 1080,
        deviceHeight: 2400
      })
    ).toEqual({ x: 540, y: 1200 });
  });

  it('clamps coordinates inside the device bounds', () => {
    expect(
      mapBrowserPointToDevice({
        clientX: -20,
        clientY: 9999,
        elementLeft: 0,
        elementTop: 0,
        elementWidth: 200,
        elementHeight: 400,
        deviceWidth: 1080,
        deviceHeight: 2400
      })
    ).toEqual({ x: 0, y: 2399 });
  });
});
