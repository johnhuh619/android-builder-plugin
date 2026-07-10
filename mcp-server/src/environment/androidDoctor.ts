import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { runCommand, type CommandResult } from '../shared/command.js';
import { fail, ok, type Failure, type Success } from '../shared/result.js';

type DoctorStatus = 'pass' | 'warn' | 'fail';

export interface DoctorCheck {
  id:
    | 'java'
    | 'gradle'
    | 'androidStudio'
    | 'sdkRoot'
    | 'adb'
    | 'emulator'
    | 'sdkmanager'
    | 'avdmanager'
    | 'platform'
    | 'buildTools'
    | 'licenses';
  status: DoctorStatus;
  detail: string;
  path?: string;
  version?: string;
  nextAction?: string;
}

export interface AndroidDoctorInput {
  sdkRoot?: string;
}

export interface AndroidDoctorDependencies {
  env: NodeJS.ProcessEnv;
  homeDir: string;
  pathExists(path: string): boolean;
  readDirectory(path: string): string[];
  readText(path: string): string;
  run: typeof runCommand;
}

export interface AndroidDoctorReport {
  healthy: boolean;
  sdkRoot: string | null;
  checks: DoctorCheck[];
  required: {
    java: '17';
    gradle: '9.1.0';
    compileSdk: '36.1';
    buildTools: '36.0.0';
  };
}

export type AndroidDoctorResult = Success<{ report: AndroidDoctorReport }> | Failure;

const REQUIRED = {
  java: '17',
  gradle: '9.1.0',
  compileSdk: '36.1',
  buildTools: '36.0.0'
} as const;

const REQUIRED_LICENSE_FILES = ['android-sdk-license', 'android-sdk-preview-license'] as const;

function defaultDependencies(): AndroidDoctorDependencies {
  return {
    env: process.env,
    homeDir: homedir(),
    pathExists: existsSync,
    readDirectory: readdirSync,
    readText: (path) => readFileSync(path, 'utf8'),
    run: runCommand
  };
}

function executable(name: string): string {
  return process.platform === 'win32' ? `${name}.exe` : name;
}

function check(id: DoctorCheck['id'], status: DoctorStatus, detail: string, options: Omit<DoctorCheck, 'id' | 'status' | 'detail'> = {}): DoctorCheck {
  return { id, status, detail, ...options };
}

function javaVersion(output: string): string | null {
  return output.match(/(?:openjdk|java)(?: version)?\s+"?([^"\s]+)"?/i)?.[1] ?? null;
}

function javacVersion(output: string): string | null {
  return output.match(/^javac\s+([^\s]+)$/m)?.[1] ?? null;
}

function javaMajor(version: string): number | null {
  const major = Number.parseInt(version.replace(/^1\./, '').split(/[._-]/, 1)[0] ?? '', 10);
  return Number.isFinite(major) ? major : null;
}

function gradleVersion(output: string): string | null {
  return output.match(/^Gradle\s+([^\s]+)$/m)?.[1] ?? null;
}

async function runFromPathFirst(
  dependencies: AndroidDoctorDependencies,
  command: string,
  args: string[],
  fallbackPaths: string[]
): Promise<{ path: string; result: CommandResult }> {
  const candidates = [command, ...fallbackPaths.filter((path) => dependencies.pathExists(path))];
  let lastResult: CommandResult | undefined;

  for (const candidate of candidates) {
    const result = await dependencies.run(candidate, args, { env: dependencies.env, timeoutMs: 10_000 });
    if (result.ok) {
      return { path: candidate, result };
    }
    lastResult = result;
  }

  return {
    path: command,
    result: lastResult ?? fail('COMMAND_FAILED', `${command} ${args.join(' ')}`, null, '', 'Command was not found.')
  };
}

function resolveSdkRoot(input: AndroidDoctorInput | undefined, dependencies: AndroidDoctorDependencies): string | null {
  const candidates = [
    input?.sdkRoot,
    dependencies.env.ANDROID_HOME,
    dependencies.env.ANDROID_SDK_ROOT,
    join(dependencies.homeDir, 'Library', 'Android', 'sdk'),
    '/opt/homebrew/share/android-sdk',
    '/usr/local/share/android-sdk'
  ].filter((candidate): candidate is string => Boolean(candidate));

  return candidates.find((candidate) => dependencies.pathExists(candidate)) ?? null;
}

function commandPathCandidates(command: string, dependencies: AndroidDoctorDependencies): string[] {
  const commandName = executable(command);
  const inheritedPathCandidates = (dependencies.env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .map((directory) => join(directory, commandName));

  return [
    ...inheritedPathCandidates,
    join('/opt/homebrew/bin', commandName),
    join('/usr/local/bin', commandName)
  ];
}

function sdkToolCheck(
  id: 'adb' | 'emulator' | 'sdkmanager' | 'avdmanager',
  sdkRoot: string | null,
  dependencies: AndroidDoctorDependencies,
  paths: string[],
  nextAction: string
): DoctorCheck {
  const sdkCandidates = sdkRoot ? paths.map((relativePath) => join(sdkRoot, relativePath)) : [];
  const path = [...commandPathCandidates(id, dependencies), ...sdkCandidates].find((candidate) =>
    dependencies.pathExists(candidate)
  );
  return path
    ? check(id, 'pass', `${id} is available.`, { path })
    : check(id, 'fail', sdkRoot ? `${id} was not found on PATH or under ${sdkRoot}.` : `${id} was not found on PATH.`, {
        nextAction
      });
}

function platformCheck(sdkRoot: string | null, dependencies: AndroidDoctorDependencies): DoctorCheck {
  const relativePath = join('platforms', `android-${REQUIRED.compileSdk}`);
  const path = sdkRoot ? join(sdkRoot, relativePath) : null;
  const metadataPath = path ? join(path, 'package.xml') : null;

  if (!path || !metadataPath || !dependencies.pathExists(path) || !dependencies.pathExists(metadataPath)) {
    return check('platform', 'fail', `Android SDK Platform ${REQUIRED.compileSdk} is not installed.`, {
      nextAction: `Install Android SDK Platform ${REQUIRED.compileSdk} using sdkmanager \"platforms;android-${REQUIRED.compileSdk}\".`
    });
  }

  const metadata = dependencies.readText(metadataPath);
  const apiLevel = metadata.match(/<api-level>\s*([^<\s]+)\s*<\/api-level>/i)?.[1];
  const displayName = metadata.match(/<display-name>\s*([^<]+?)\s*<\/display-name>/i)?.[1]?.trim();

  if (apiLevel === REQUIRED.compileSdk && displayName === `Android SDK Platform ${REQUIRED.compileSdk}`) {
    return check('platform', 'pass', displayName, { path, version: apiLevel });
  }

  return check('platform', 'fail', `Installed platform metadata does not describe Android SDK Platform ${REQUIRED.compileSdk}.`, {
    path,
    version: apiLevel,
    nextAction: `Install Android SDK Platform ${REQUIRED.compileSdk} using sdkmanager \"platforms;android-${REQUIRED.compileSdk}\".`
  });
}

function buildToolsCheck(sdkRoot: string | null, dependencies: AndroidDoctorDependencies): DoctorCheck {
  const path = sdkRoot ? join(sdkRoot, 'build-tools', REQUIRED.buildTools) : null;

  return path && dependencies.pathExists(path)
    ? check('buildTools', 'pass', `Android SDK Build-Tools ${REQUIRED.buildTools} is installed.`, {
        path,
        version: REQUIRED.buildTools
      })
    : check('buildTools', 'fail', `Android SDK Build-Tools ${REQUIRED.buildTools} is not installed.`, {
        nextAction: `Install Android SDK Build-Tools ${REQUIRED.buildTools} using sdkmanager \"build-tools;${REQUIRED.buildTools}\".`
      });
}

function licensesCheck(sdkRoot: string | null, dependencies: AndroidDoctorDependencies): DoctorCheck {
  if (!sdkRoot) {
    return check('licenses', 'fail', 'Android SDK root was not found.', {
      nextAction: 'Run sdkmanager --licenses after configuring the Android SDK root.'
    });
  }

  const accepted = REQUIRED_LICENSE_FILES.every((file) => {
    const path = join(sdkRoot, 'licenses', file);
    if (!dependencies.pathExists(path)) {
      return false;
    }

    return dependencies.readText(path).split(/\r?\n/).some((token) => /^[a-f0-9]{40}$/i.test(token.trim()));
  });

  return accepted
    ? check('licenses', 'pass', 'Required Android SDK license files contain accepted tokens.', { path: join(sdkRoot, 'licenses') })
    : check('licenses', 'fail', 'Required Android SDK license files do not contain accepted tokens.', {
        path: join(sdkRoot, 'licenses'),
        nextAction: 'Run sdkmanager --licenses and accept the required Android SDK licenses.'
      });
}

export async function runAndroidDoctor(
  input?: AndroidDoctorInput,
  dependencies: AndroidDoctorDependencies = defaultDependencies()
): Promise<AndroidDoctorResult> {
  if (input?.sdkRoot !== undefined && (typeof input.sdkRoot !== 'string' || input.sdkRoot.trim().length === 0)) {
    return fail('ENVIRONMENT_INVALID', 'android_doctor', null, '', 'sdkRoot must be a non-empty string when provided.', [
      'Pass an existing Android SDK root path or omit sdkRoot to use environment discovery.'
    ]);
  }

  try {
    const java = await runFromPathFirst(dependencies, 'java', ['-version'], [
      ...(dependencies.env.JAVA_HOME ? [join(dependencies.env.JAVA_HOME, 'bin', executable('java'))] : []),
      join('/opt/homebrew/bin', executable('java')),
      join('/usr/local/bin', executable('java'))
    ]);
    const javaOutput = java.result.ok ? `${java.result.stdout}\n${java.result.stderr}` : '';
    const detectedJavaVersion = javaVersion(javaOutput);
    const detectedJavaMajor = detectedJavaVersion ? javaMajor(detectedJavaVersion) : null;
    const javac = await runFromPathFirst(dependencies, 'javac', ['-version'], [
      ...(dependencies.env.JAVA_HOME ? [join(dependencies.env.JAVA_HOME, 'bin', executable('javac'))] : []),
      join('/opt/homebrew/bin', executable('javac')),
      join('/usr/local/bin', executable('javac'))
    ]);
    const javacOutput = javac.result.ok ? `${javac.result.stdout}\n${javac.result.stderr}` : '';
    const detectedJavacVersion = javacVersion(javacOutput);
    const detectedJavacMajor = detectedJavacVersion ? javaMajor(detectedJavacVersion) : null;
    const hasCompatibleJdk =
      java.result.ok &&
      javac.result.ok &&
      detectedJavaVersion !== null &&
      detectedJavacVersion !== null &&
      detectedJavaMajor !== null &&
      detectedJavacMajor !== null &&
      detectedJavaMajor >= Number(REQUIRED.java) &&
      detectedJavacMajor >= Number(REQUIRED.java) &&
      detectedJavaMajor === detectedJavacMajor;
    const javaCheck =
      hasCompatibleJdk
        ? check('java', 'pass', `JDK ${detectedJavacVersion} provides compatible java and javac commands.`, {
            path: javac.path,
            version: detectedJavacVersion
          })
        : check('java', 'fail', 'A compatible JDK with matching java and javac commands (version 17 or later) was not found.', {
            path: javac.result.ok ? javac.path : java.path,
            version: detectedJavacVersion ?? detectedJavaVersion ?? undefined,
            nextAction: 'Install JDK 17 or later and make matching java and javac commands available on PATH.'
          });

    const gradle = await runFromPathFirst(dependencies, 'gradle', ['--version'], [
      join('/opt/homebrew/bin', executable('gradle')),
      join('/usr/local/bin', executable('gradle'))
    ]);
    const detectedGradleVersion = gradle.result.ok ? gradleVersion(gradle.result.stdout) : null;
    const gradleCheck =
      detectedGradleVersion === REQUIRED.gradle
        ? check('gradle', 'pass', `Gradle ${REQUIRED.gradle} is available for wrapper bootstrap.`, {
            path: gradle.path,
            version: detectedGradleVersion
          })
        : check('gradle', 'fail', `Gradle ${REQUIRED.gradle} is required for scaffold wrapper bootstrap.`, {
            path: gradle.path,
            version: detectedGradleVersion ?? undefined,
            nextAction: `Install Gradle ${REQUIRED.gradle} and make it available on PATH.`
          });

    const studioPath = '/Applications/Android Studio.app';
    const androidStudioCheck = dependencies.pathExists(studioPath)
      ? check('androidStudio', 'pass', 'Android Studio is installed.', { path: studioPath })
      : check('androidStudio', 'warn', 'Android Studio was not found; the command-line toolchain can still be used.', {
          nextAction: 'Install Android Studio if IDE workflows are required.'
        });

    const sdkRoot = resolveSdkRoot(input, dependencies);
    const sdkRootCheck = sdkRoot
      ? check('sdkRoot', 'pass', 'Android SDK root is available.', { path: sdkRoot })
      : check('sdkRoot', 'fail', 'Android SDK root was not found.', {
          nextAction: 'Set ANDROID_HOME or ANDROID_SDK_ROOT to an installed Android SDK.'
        });

    const checks = [
      javaCheck,
      gradleCheck,
      androidStudioCheck,
      sdkRootCheck,
      sdkToolCheck('adb', sdkRoot, dependencies, [join('platform-tools', executable('adb'))], 'Install Android SDK Platform-Tools.'),
      sdkToolCheck('emulator', sdkRoot, dependencies, [join('emulator', executable('emulator'))], 'Install the Android Emulator SDK package.'),
      sdkToolCheck(
        'sdkmanager',
        sdkRoot,
        dependencies,
        [join('cmdline-tools', 'latest', 'bin', executable('sdkmanager')), join('cmdline-tools', 'bin', executable('sdkmanager'))],
        'Install Android SDK Command-line Tools (latest).'
      ),
      sdkToolCheck(
        'avdmanager',
        sdkRoot,
        dependencies,
        [join('cmdline-tools', 'latest', 'bin', executable('avdmanager')), join('cmdline-tools', 'bin', executable('avdmanager'))],
        'Install Android SDK Command-line Tools (latest).'
      ),
      platformCheck(sdkRoot, dependencies),
      buildToolsCheck(sdkRoot, dependencies),
      licensesCheck(sdkRoot, dependencies)
    ];

    return ok({
      report: {
        healthy: checks.filter((candidate) => candidate.id !== 'androidStudio').every((candidate) => candidate.status === 'pass'),
        sdkRoot,
        checks,
        required: REQUIRED
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail('ENVIRONMENT_INVALID', 'android_doctor', null, '', message, [
      'Check Android SDK paths and filesystem permissions, then run android_doctor again.'
    ]);
  }
}
