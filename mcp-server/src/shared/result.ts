export type ErrorClassification =
  | 'GRADLE_NOT_FOUND'
  | 'ANDROID_SDK_NOT_FOUND'
  | 'NO_DEVICES'
  | 'MULTIPLE_DEVICES'
  | 'DEVICE_OFFLINE'
  | 'GRADLE_BUILD_FAILED'
  | 'APK_NOT_FOUND'
  | 'ADB_INSTALL_FAILED'
  | 'APP_LAUNCH_FAILED'
  | 'LOGCAT_CAPTURE_FAILED'
  | 'UI_HIERARCHY_UNAVAILABLE'
  | 'UI_ELEMENT_NOT_FOUND'
  | 'COMMAND_TIMEOUT'
  | 'COMMAND_FAILED'
  | 'ENVIRONMENT_INVALID'
  | 'SESSION_INVALID'
  | 'SCAFFOLD_DESTINATION_NOT_EMPTY'
  | 'AVD_NOT_FOUND'
  | 'EMULATOR_BOOT_FAILED'
  | 'EMULATOR_NOT_OWNED'
  | 'DESTRUCTIVE_CONFIRMATION_REQUIRED'
  | 'APP_FOREGROUND_NOT_CONFIRMED'
  | 'UI_REFERENCE_STALE'
  | 'SCREENSHOT_METADATA_MISMATCH'
  | 'SCREENSHOT_COMPARISON_FAILED'
  | 'SCREEN_RECORDING_FAILED'
  | 'ANDROID_TEST_RESULT_UNAVAILABLE'
  | 'ARTIFACT_EXISTS'
  | 'PERFORMANCE_CONFIG_INVALID'
  | 'PERFORMANCE_PROJECT_UNSUPPORTED'
  | 'PERFORMANCE_SETUP_CONFLICT'
  | 'PERFORMANCE_CONFIRMATION_EXPIRED'
  | 'PERFETTO_CAPTURE_FAILED';

export type Success<T extends object> = { ok: true } & T;

export interface Failure {
  ok: false;
  classification: ErrorClassification;
  command: string;
  exitCode: number | null;
  stdoutTail: string;
  stderrTail: string;
  nextActions: string[];
}

const DEFAULT_TAIL_LENGTH = 4000;

export function ok<T extends object>(value: T): Success<T> {
  return { ok: true, ...value };
}

export function tail(value: string, length = DEFAULT_TAIL_LENGTH): string {
  return value.slice(-length);
}

export function maskSecrets(value: string): string {
  return value
    .replace(/(Authorization\s*:?\s*Bearer\s+)[^"'\s]+/gi, '$1[REDACTED]')
    .replace(/(password\s*=\s*)[^"'\s&]+/gi, '$1[REDACTED]')
    .replace(/((?:--)?password\s+)(?:"[^"]*"|'[^']*'|[^"'\s&]+)/gi, '$1[REDACTED]')
    .replace(/((?:--)?[\w-]*token\s*=\s*)[^"'\s&]+/gi, '$1[REDACTED]')
    .replace(/(--[\w-]*token\s+)(?:"[^"]*"|'[^']*'|[^"'\s&]+)/gi, '$1[REDACTED]')
    .replace(/(token\s*:\s*)[^"'\s]+/gi, '$1[REDACTED]');
}

export function fail(
  classification: ErrorClassification,
  command: string,
  exitCode: number | null,
  stdout: string,
  stderr: string,
  nextActions: string[] = []
): Failure {
  return {
    ok: false,
    classification,
    command: maskSecrets(command),
    exitCode,
    stdoutTail: tail(maskSecrets(stdout)),
    stderrTail: tail(maskSecrets(stderr)),
    nextActions
  };
}
