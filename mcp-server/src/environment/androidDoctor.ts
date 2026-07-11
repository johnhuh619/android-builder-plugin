import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { runCommand, type CommandResult } from '../shared/command.js';
import { resolveGradleExecutable } from '../shared/gradleExecutable.js';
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

interface PackageLicenseRequirement {
  id: string;
  token: string;
}

interface ParsedPackageMetadata {
  apiLevel: string | null;
  displayName: string | null;
  revision: string | null;
  licenses: PackageLicenseRequirement[];
}

interface PackageProbe {
  installPath: string | null;
  metadataPath: string | null;
  installed: boolean;
  metadata: ParsedPackageMetadata | null;
}

type XmlRecord = Record<string, unknown>;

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

function asXmlRecord(value: unknown): XmlRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as XmlRecord) : null;
}

function asXmlArray(value: unknown): unknown[] {
  if (value === undefined || value === null) {
    return [];
  }

  return Array.isArray(value) ? value : [value];
}

function asXmlString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function revisionVersion(value: unknown): string | null {
  const revision = asXmlRecord(value);
  const major = asXmlString(revision?.major);
  if (!major) {
    return null;
  }

  return `${major}.${asXmlString(revision?.minor) ?? '0'}.${asXmlString(revision?.micro) ?? '0'}`;
}

function parsePackageMetadata(xml: string, expectedPackagePath: string): ParsedPackageMetadata | null {
  if (XMLValidator.validate(xml) !== true) {
    return null;
  }

  try {
    const parsed = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '',
      removeNSPrefix: true,
      parseTagValue: false
    }).parse(xml) as unknown;
    const repository = asXmlRecord(asXmlRecord(parsed)?.repository);
    if (!repository) {
      return null;
    }

    const packageMetadata = asXmlArray(repository.localPackage)
      .map(asXmlRecord)
      .find((candidate) => asXmlString(candidate?.path) === expectedPackagePath);
    if (!packageMetadata) {
      return null;
    }

    const licenseTexts = new Map<string, string>();
    for (const rawLicense of asXmlArray(repository.license)) {
      const license = asXmlRecord(rawLicense);
      const id = asXmlString(license?.id)?.trim();
      const body = asXmlString(license?.['#text']);
      if (id && /^[a-z0-9._-]+$/i.test(id) && id !== '.' && id !== '..' && body && asXmlString(license?.type) === 'text') {
        licenseTexts.set(id, body);
      }
    }

    const licenses: PackageLicenseRequirement[] = [];
    for (const rawUse of asXmlArray(packageMetadata['uses-license'])) {
      const reference = asXmlString(asXmlRecord(rawUse)?.ref)?.trim();
      const body = reference ? licenseTexts.get(reference) : undefined;
      if (!reference || body === undefined) {
        return null;
      }

      licenses.push({
        id: reference,
        token: createHash('sha1').update(body, 'utf8').digest('hex')
      });
    }

    if (licenses.length === 0) {
      return null;
    }

    const typeDetails = asXmlRecord(packageMetadata['type-details']);
    const platformDetails = asXmlRecord(typeDetails?.['platform-details']);

    return {
      apiLevel: asXmlString(typeDetails?.['api-level'] ?? platformDetails?.['api-level']),
      displayName: asXmlString(packageMetadata['display-name'])?.trim() ?? null,
      revision: revisionVersion(packageMetadata.revision),
      licenses
    };
  } catch {
    return null;
  }
}

function probePackage(
  sdkRoot: string | null,
  relativePath: string[],
  expectedPackagePath: string,
  dependencies: AndroidDoctorDependencies
): PackageProbe {
  const installPath = sdkRoot ? join(sdkRoot, ...relativePath) : null;
  const metadataPath = installPath ? join(installPath, 'package.xml') : null;
  const installed = installPath !== null && dependencies.pathExists(installPath);

  if (!installed || !metadataPath || !dependencies.pathExists(metadataPath)) {
    return { installPath, metadataPath, installed, metadata: null };
  }

  return {
    installPath,
    metadataPath,
    installed,
    metadata: parsePackageMetadata(dependencies.readText(metadataPath), expectedPackagePath)
  };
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

function hasValidPlatformMetadata(probe: PackageProbe): boolean {
  return (
    probe.metadata?.apiLevel === REQUIRED.compileSdk &&
    probe.metadata.displayName === `Android SDK Platform ${REQUIRED.compileSdk}`
  );
}

function hasValidBuildToolsMetadata(probe: PackageProbe): boolean {
  return probe.metadata?.revision === REQUIRED.buildTools;
}

function platformCheck(probe: PackageProbe): DoctorCheck {
  if (probe.installed && hasValidPlatformMetadata(probe)) {
    return check('platform', 'pass', probe.metadata?.displayName ?? `Android SDK Platform ${REQUIRED.compileSdk}`, {
      path: probe.installPath ?? undefined,
      version: probe.metadata?.apiLevel ?? undefined
    });
  }

  return check(
    'platform',
    'fail',
    probe.installed
      ? `Installed platform metadata does not describe Android SDK Platform ${REQUIRED.compileSdk}.`
      : `Android SDK Platform ${REQUIRED.compileSdk} is not installed.`,
    {
      path: probe.installPath ?? undefined,
      version: probe.metadata?.apiLevel ?? undefined,
      nextAction: `Install Android SDK Platform ${REQUIRED.compileSdk} using sdkmanager \"platforms;android-${REQUIRED.compileSdk}\".`
    }
  );
}

function buildToolsCheck(probe: PackageProbe): DoctorCheck {
  if (probe.installed && hasValidBuildToolsMetadata(probe)) {
    return check('buildTools', 'pass', `Android SDK Build-Tools ${REQUIRED.buildTools} is installed.`, {
      path: probe.installPath ?? undefined,
      version: REQUIRED.buildTools
    });
  }

  return check(
    'buildTools',
    'fail',
    probe.installed
      ? `Installed build-tools metadata does not describe Android SDK Build-Tools ${REQUIRED.buildTools}.`
      : `Android SDK Build-Tools ${REQUIRED.buildTools} is not installed.`,
    {
      path: probe.installPath ?? undefined,
      version: probe.metadata?.revision ?? undefined,
      nextAction: `Install Android SDK Build-Tools ${REQUIRED.buildTools} using sdkmanager \"build-tools;${REQUIRED.buildTools}\".`
    }
  );
}

function licensesCheck(
  sdkRoot: string | null,
  dependencies: AndroidDoctorDependencies,
  platformProbe: PackageProbe,
  buildToolsProbe: PackageProbe
): DoctorCheck {
  if (!sdkRoot) {
    return check('licenses', 'fail', 'Android SDK root was not found.', {
      nextAction: 'Run sdkmanager --licenses after configuring the Android SDK root.'
    });
  }

  const packageProbes = [platformProbe, ...(buildToolsProbe.installed ? [buildToolsProbe] : [])];
  const metadataIsValid =
    hasValidPlatformMetadata(platformProbe) &&
    (!buildToolsProbe.installed || hasValidBuildToolsMetadata(buildToolsProbe));
  const requirements = packageProbes.flatMap((probe) => probe.metadata?.licenses ?? []);
  const accepted =
    metadataIsValid &&
    requirements.length > 0 &&
    requirements.every((requirement) => {
      const path = join(sdkRoot, 'licenses', requirement.id);
      if (!dependencies.pathExists(path)) {
        return false;
      }

      return dependencies
        .readText(path)
        .split(/\r?\n/)
        .some((token) => token.trim().toLowerCase() === requirement.token);
    });

  return accepted
    ? check('licenses', 'pass', 'Required installed-package licenses are accepted.', { path: join(sdkRoot, 'licenses') })
    : check('licenses', 'fail', 'Required installed-package license evidence is missing or invalid.', {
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

    const gradlePath = resolveGradleExecutable(dependencies);
    const gradleResult = await dependencies.run(gradlePath, ['--version'], {
      env: dependencies.env,
      timeoutMs: 10_000
    });
    const detectedGradleVersion = gradleResult.ok ? gradleVersion(gradleResult.stdout) : null;
    const gradleCheck =
      detectedGradleVersion === REQUIRED.gradle
        ? check('gradle', 'pass', `Gradle ${REQUIRED.gradle} is available for wrapper bootstrap.`, {
            path: gradlePath,
            version: detectedGradleVersion
          })
        : check('gradle', 'fail', `Gradle ${REQUIRED.gradle} is required for scaffold wrapper bootstrap.`, {
            path: gradlePath,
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
    const platformProbe = probePackage(
      sdkRoot,
      ['platforms', `android-${REQUIRED.compileSdk}`],
      `platforms;android-${REQUIRED.compileSdk}`,
      dependencies
    );
    const buildToolsProbe = probePackage(
      sdkRoot,
      ['build-tools', REQUIRED.buildTools],
      `build-tools;${REQUIRED.buildTools}`,
      dependencies
    );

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
      platformCheck(platformProbe),
      buildToolsCheck(buildToolsProbe),
      licensesCheck(sdkRoot, dependencies, platformProbe, buildToolsProbe)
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
