import { describe, expect, it } from 'vitest';
import { summarizeCrashLogs } from '../src/android/logcat.js';
import { buildLogcatCaptureArgs, buildLogcatStreamArgs } from '../src/tools/handlers.js';

describe('logcat helpers', () => {
  it('summarizes fatal AndroidRuntime crash blocks', () => {
    const output = [
      '07-08 12:00:00.000  1000  1000 E AndroidRuntime: FATAL EXCEPTION: main',
      '07-08 12:00:00.000  1000  1000 E AndroidRuntime: Process: com.example.demo, PID: 42',
      '07-08 12:00:00.000  1000  1000 E AndroidRuntime: java.lang.IllegalStateException: boom',
      '07-08 12:00:00.000  1000  1000 E AndroidRuntime: \tat com.example.demo.MainActivity.onCreate(MainActivity.kt:12)',
      '07-08 12:00:00.000  1000  1000 E AndroidRuntime: \tat android.app.Activity.performCreate(Activity.java:9000)',
      '07-08 12:00:00.100  1000  1000 W ActivityTaskManager: Force finishing activity'
    ].join('\n');

    expect(summarizeCrashLogs(output)).toEqual({
      errorLineCount: 5,
      crashes: [
        {
          process: 'com.example.demo',
          exception: 'java.lang.IllegalStateException: boom',
          topFrame: 'at com.example.demo.MainActivity.onCreate(MainActivity.kt:12)',
          lines: [
            '07-08 12:00:00.000  1000  1000 E AndroidRuntime: FATAL EXCEPTION: main',
            '07-08 12:00:00.000  1000  1000 E AndroidRuntime: Process: com.example.demo, PID: 42',
            '07-08 12:00:00.000  1000  1000 E AndroidRuntime: java.lang.IllegalStateException: boom',
            '07-08 12:00:00.000  1000  1000 E AndroidRuntime: \tat com.example.demo.MainActivity.onCreate(MainActivity.kt:12)',
            '07-08 12:00:00.000  1000  1000 E AndroidRuntime: \tat android.app.Activity.performCreate(Activity.java:9000)'
          ]
        }
      ]
    });
  });

  it('summarizes brief AndroidRuntime crash blocks', () => {
    const output = [
      'E/AndroidRuntime( 123): FATAL EXCEPTION: main',
      'E/AndroidRuntime( 123): Process: com.example.demo, PID: 42',
      'E/AndroidRuntime( 123): java.lang.IllegalStateException: boom',
      'E/AndroidRuntime( 123): \tat com.example.demo.Main.onCreate(Main.kt:10)'
    ].join('\n');

    expect(summarizeCrashLogs(output)).toEqual({
      errorLineCount: 4,
      crashes: [
        {
          process: 'com.example.demo',
          exception: 'java.lang.IllegalStateException: boom',
          topFrame: 'at com.example.demo.Main.onCreate(Main.kt:10)',
          lines: [
            'E/AndroidRuntime( 123): FATAL EXCEPTION: main',
            'E/AndroidRuntime( 123): Process: com.example.demo, PID: 42',
            'E/AndroidRuntime( 123): java.lang.IllegalStateException: boom',
            'E/AndroidRuntime( 123): \tat com.example.demo.Main.onCreate(Main.kt:10)'
          ]
        }
      ]
    });
  });
});

describe('logcat command argument builders', () => {
  it('builds capture args with a bounded line count', () => {
    expect(buildLogcatCaptureArgs('emulator-5554', 250)).toEqual([
      '-s',
      'emulator-5554',
      'logcat',
      '-d',
      '-t',
      '250'
    ]);
    expect(buildLogcatCaptureArgs('emulator-5554', 100_000)).toEqual([
      '-s',
      'emulator-5554',
      'logcat',
      '-d',
      '-t',
      '5000'
    ]);
  });

  it('builds stream args', () => {
    expect(buildLogcatStreamArgs('emulator-5554')).toEqual(['-s', 'emulator-5554', 'logcat']);
  });
});
