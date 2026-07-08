import { describe, expect, it } from 'vitest';
import {
  centerOf,
  findUiElement,
  parseBounds,
  parseUiHierarchy
} from '../src/android/ui.js';

const fixture = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example.demo" content-desc="" bounds="[0,0][1080,1920]">
    <node index="1" text="Login" resource-id="com.example.demo:id/login" class="android.widget.Button" package="com.example.demo" content-desc="Sign in" bounds="[100,200][500,320]" />
  </node>
</hierarchy>`;

describe('ui hierarchy helpers', () => {
  it('parses UIAutomator bounds', () => {
    expect(parseBounds('[100,200][500,320]')).toEqual({
      left: 100,
      top: 200,
      right: 500,
      bottom: 320
    });
  });

  it('calculates the rounded center of bounds', () => {
    expect(
      centerOf({
        left: 100,
        top: 200,
        right: 500,
        bottom: 320
      })
    ).toEqual({ x: 300, y: 260 });
  });

  it('flattens UIAutomator XML nodes', () => {
    expect(parseUiHierarchy(fixture)).toEqual([
      {
        text: '',
        resourceId: '',
        className: 'android.widget.FrameLayout',
        packageName: 'com.example.demo',
        contentDescription: '',
        bounds: {
          left: 0,
          top: 0,
          right: 1080,
          bottom: 1920
        }
      },
      {
        text: 'Login',
        resourceId: 'com.example.demo:id/login',
        className: 'android.widget.Button',
        packageName: 'com.example.demo',
        contentDescription: 'Sign in',
        bounds: {
          left: 100,
          top: 200,
          right: 500,
          bottom: 320
        }
      }
    ]);
  });

  it('finds an element by text', () => {
    const match = findUiElement(parseUiHierarchy(fixture), { text: 'Login' });

    expect(match?.resourceId).toBe('com.example.demo:id/login');
  });

  it('does not match an empty selector', () => {
    const match = findUiElement(parseUiHierarchy(fixture), {});

    expect(match).toBeNull();
  });

  it('does not match an empty resource-id selector', () => {
    const match = findUiElement(parseUiHierarchy(fixture), { resourceId: '' });

    expect(match).toBeNull();
  });

  it('finds an element by resource-id suffix', () => {
    const match = findUiElement(parseUiHierarchy(fixture), { resourceId: 'login' });

    expect(match?.resourceId).toBe('com.example.demo:id/login');
  });

  it('does not match hierarchical resource ids by generic slash suffix', () => {
    const nodes = [
      {
        text: '',
        resourceId: 'auth/login',
        className: 'android.widget.Button',
        packageName: 'com.example.demo',
        contentDescription: '',
        bounds: {
          left: 0,
          top: 0,
          right: 100,
          bottom: 100
        }
      }
    ];

    const match = findUiElement(nodes, { resourceId: 'login' });

    expect(match).toBeNull();
  });

  it('finds an element by content description', () => {
    const match = findUiElement(parseUiHierarchy(fixture), { contentDescription: 'Sign in' });

    expect(match?.className).toBe('android.widget.Button');
  });
});
