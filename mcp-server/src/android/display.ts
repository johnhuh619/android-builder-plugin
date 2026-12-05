export interface DisplaySize {
  width: number;
  height: number;
}

export interface BrowserPoint {
  clientX: number;
  clientY: number;
  elementLeft: number;
  elementTop: number;
  elementWidth: number;
  elementHeight: number;
  deviceWidth: number;
  deviceHeight: number;
}

export function parseWmSize(output: string): DisplaySize {
  const matches = [...output.matchAll(/(?:Physical|Override) size:\s*(\d+)x(\d+)/g)];
  const selected = matches.at(-1);

  if (!selected) {
    throw new Error('Unable to parse Android display size from adb shell wm size output.');
  }

  return {
    width: Number(selected[1]),
    height: Number(selected[2])
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function mapBrowserPointToDevice(point: BrowserPoint): { x: number; y: number } {
  if (point.elementWidth <= 0 || point.elementHeight <= 0) {
    throw new Error('Browser mirror element dimensions must be positive.');
  }

  const relativeX = clamp((point.clientX - point.elementLeft) / point.elementWidth, 0, 1);
  const relativeY = clamp((point.clientY - point.elementTop) / point.elementHeight, 0, 1);

  return {
    x: clamp(Math.round(relativeX * point.deviceWidth), 0, point.deviceWidth - 1),
    y: clamp(Math.round(relativeY * point.deviceHeight), 0, point.deviceHeight - 1)
  };
}
