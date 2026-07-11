import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  rmdirSync,
  unlinkSync
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { runCommand } from '../shared/command.js';
import {
  resolveGradleExecutable,
  type GradleExecutableDependencies
} from '../shared/gradleExecutable.js';
import { fail, ok, type Failure, type Success } from '../shared/result.js';
import { scaffoldFileSystem } from './scaffoldFs.js';

export interface ScaffoldComposeAppInput {
  destination: string;
  projectName: string;
  applicationId: string;
  packageName?: string;
}

export interface ScaffoldVersions {
  gradle: '9.1.0';
  agp: '9.0.1';
  kotlin: '2.2.10';
  composeBom: '2026.04.01';
  media3: '1.10.1';
  compileSdk: '36.1';
  targetSdk: 36;
  minSdk: 23;
  jdk: 17;
}

export type ScaffoldCommandRunner = typeof runCommand;
export type ScaffoldGradleDependencies = GradleExecutableDependencies;

const COMMAND = 'scaffold_compose_app';

export const SCAFFOLD_VERSIONS: ScaffoldVersions = {
  gradle: '9.1.0',
  agp: '9.0.1',
  kotlin: '2.2.10',
  composeBom: '2026.04.01',
  media3: '1.10.1',
  compileSdk: '36.1',
  targetSdk: 36,
  minSdk: 23,
  jdk: 17
};

const EXPECTED_FILES = [
  '.gitignore',
  'app/build.gradle.kts',
  'app/src/androidTest/java/{packagePath}/{projectName}InstrumentedTest.kt',
  'app/src/main/AndroidManifest.xml',
  'app/src/main/java/{packagePath}/MainActivity.kt',
  'app/src/main/java/{packagePath}/ui/theme/Theme.kt',
  'app/src/main/res/values/strings.xml',
  'app/src/main/res/values/themes.xml',
  'app/src/test/java/{packagePath}/{projectName}UnitTest.kt',
  'build.gradle.kts',
  'gradle.properties',
  'gradle/libs.versions.toml',
  'gradle/wrapper/gradle-wrapper.jar',
  'gradle/wrapper/gradle-wrapper.properties',
  'gradlew',
  'gradlew.bat',
  'settings.gradle.kts'
] as const;

const RESERVED_IDENTIFIERS = new Set([
  'as',
  'break',
  'class',
  'continue',
  'do',
  'else',
  'false',
  'for',
  'fun',
  'if',
  'in',
  'interface',
  'is',
  'null',
  'object',
  'package',
  'return',
  'super',
  'this',
  'throw',
  'true',
  'try',
  'typealias',
  'typeof',
  'val',
  'var',
  'when',
  'while'
]);

function validationFailure(message: string): Failure {
  return fail('COMMAND_FAILED', COMMAND, null, '', message, [
    'Use a project name beginning with a letter and containing only letters, digits, or underscores.',
    'Use dot-separated application and package identifiers with non-keyword segments.'
  ]);
}

function destinationFailure(destination: string, message: string): Failure {
  return fail('SCAFFOLD_DESTINATION_NOT_EMPTY', COMMAND, null, '', message, [
    `Choose a missing or empty destination: ${destination}`,
    'Move existing files elsewhere before scaffolding.'
  ]);
}

function isPackageIdentifier(value: string, segmentPattern: RegExp): boolean {
  const segments = value.split('.');
  return (
    segments.length >= 2 &&
    segments.every((segment) => segmentPattern.test(segment) && !RESERVED_IDENTIFIERS.has(segment))
  );
}

function validateInput(input: ScaffoldComposeAppInput): Failure | null {
  if (input.destination.trim().length === 0) {
    return validationFailure('Destination must not be blank.');
  }

  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(input.projectName)) {
    return validationFailure(`Invalid Gradle project identifier: ${input.projectName}`);
  }

  if (!isPackageIdentifier(input.applicationId, /^[A-Za-z][A-Za-z0-9_]*$/)) {
    return validationFailure(`Invalid Android applicationId: ${input.applicationId}`);
  }

  if (input.packageName !== undefined && !isPackageIdentifier(input.packageName, /^[A-Za-z_][A-Za-z0-9_]*$/)) {
    return validationFailure(`Invalid Kotlin package name: ${input.packageName}`);
  }

  return null;
}

interface DestinationInspection {
  exists: boolean;
  identity?: { dev: bigint; ino: bigint };
  failure: Failure | null;
}

function inspectDestination(destination: string): DestinationInspection {
  try {
    const stats = lstatSync(destination, { bigint: true });
    if (stats.isSymbolicLink()) {
      return {
        exists: true,
        failure: destinationFailure(destination, `Refusing destination symlink: ${destination}`)
      };
    }
    if (!stats.isDirectory() || readdirSync(destination).length > 0) {
      return {
        exists: true,
        failure: destinationFailure(destination, `Refusing to overwrite non-empty destination: ${destination}`)
      };
    }
    return { exists: true, identity: { dev: stats.dev, ino: stats.ino }, failure: null };
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return { exists: false, failure: null };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { exists: true, failure: destinationFailure(destination, message) };
  }

}

function humanizeProjectName(projectName: string): string {
  return projectName.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
}

function expectedFiles(packagePath: string, projectName: string): string[] {
  return EXPECTED_FILES.map((path) =>
    path.replace('{packagePath}', packagePath).replace('{projectName}', projectName)
  ).sort();
}

function writeTemplate(
  root: string,
  path: string,
  contents: string,
  recordOwnership: (ownedPath: OwnedPath) => void
): void {
  const outputPath = join(root, path);
  let descriptor: number | undefined;
  let ownedFile: OwnedPath | undefined;

  try {
    descriptor = scaffoldFileSystem.openExclusiveFile(outputPath, 0o666);
    const descriptorIdentity = scaffoldFileSystem.captureDescriptorIdentity(descriptor);
    ownedFile = {
      path: outputPath,
      dev: descriptorIdentity.dev,
      ino: descriptorIdentity.ino,
      kind: 'file'
    };
    recordOwnership(ownedFile);
    scaffoldFileSystem.writeDescriptor(descriptor, Buffer.from(contents, 'utf8'));
    const finalDescriptorIdentity = scaffoldFileSystem.captureDescriptorIdentity(descriptor);
    if (
      finalDescriptorIdentity.dev !== ownedFile.dev ||
      finalDescriptorIdentity.ino !== ownedFile.ino
    ) {
      throw collisionError(`Template descriptor changed identity during generation: ${path}`);
    }
  } finally {
    if (descriptor !== undefined) {
      scaffoldFileSystem.closeDescriptor(descriptor);
    }
  }

  if (!ownedFile || !matchesOwnedPath(ownedFile)) {
    throw collisionError(`Template file changed identity during generation: ${path}`);
  }
}

function catalogContents(): string {
  return `[versions]
agp = "9.0.1"
kotlin = "2.2.10"
compose-bom = "2026.04.01"
activity-compose = "1.12.4"
lifecycle = "2.10.0"
navigation-compose = "2.9.8"
media3 = "1.10.1"
junit4 = "4.13.2"
androidx-junit = "1.3.0"
espresso = "3.7.0"

[libraries]
androidx-compose-bom = { module = "androidx.compose:compose-bom", version.ref = "compose-bom" }
androidx-compose-material3 = { module = "androidx.compose.material3:material3" }
androidx-compose-foundation = { module = "androidx.compose.foundation:foundation" }
androidx-compose-ui-test-junit4 = { module = "androidx.compose.ui:ui-test-junit4" }
androidx-compose-ui-test-manifest = { module = "androidx.compose.ui:ui-test-manifest" }
androidx-activity-compose = { module = "androidx.activity:activity-compose", version.ref = "activity-compose" }
androidx-lifecycle-runtime-compose = { module = "androidx.lifecycle:lifecycle-runtime-compose", version.ref = "lifecycle" }
androidx-lifecycle-viewmodel-compose = { module = "androidx.lifecycle:lifecycle-viewmodel-compose", version.ref = "lifecycle" }
androidx-navigation-compose = { module = "androidx.navigation:navigation-compose", version.ref = "navigation-compose" }
androidx-media3-exoplayer = { module = "androidx.media3:media3-exoplayer", version.ref = "media3" }
androidx-media3-ui-compose = { module = "androidx.media3:media3-ui-compose", version.ref = "media3" }
junit4 = { module = "junit:junit", version.ref = "junit4" }
androidx-junit = { module = "androidx.test.ext:junit", version.ref = "androidx-junit" }
androidx-espresso-core = { module = "androidx.test.espresso:espresso-core", version.ref = "espresso" }

[plugins]
android-application = { id = "com.android.application", version.ref = "agp" }
compose-compiler = { id = "org.jetbrains.kotlin.plugin.compose", version.ref = "kotlin" }
`;
}

function appBuildContents(applicationId: string, packageName: string): string {
  return `plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.compose.compiler)
}

android {
    namespace = "${packageName}"
    compileSdk {
        version = release(36) {
            minorApiLevel = 1
        }
    }

    defaultConfig {
        applicationId = "${applicationId}"
        minSdk = 23
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildFeatures {
        compose = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.media3.exoplayer)
    implementation(libs.androidx.media3.ui.compose)

    testImplementation(libs.junit4)

    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
}
`;
}

function mainActivityContents(packageName: string, projectName: string): string {
  const title = humanizeProjectName(projectName);
  return `package ${packageName}

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import ${packageName}.ui.theme.${projectName}Theme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent { ${projectName}Theme { ${projectName}App() } }
    }
}

fun fixtureStatus(advanced: Boolean): String = if (advanced) "Advanced" else "Ready"

@Composable
fun ${projectName}App() {
    var name by rememberSaveable { mutableStateOf("") }
    var advanced by rememberSaveable { mutableStateOf(false) }
    MaterialTheme {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets.safeDrawing)
                .semantics { testTagsAsResourceId = true }
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Text("${title}", modifier = Modifier.testTag("title"))
            OutlinedTextField(
                value = name,
                onValueChange = { name = it },
                label = { Text("Name") },
                modifier = Modifier.testTag("name_input")
            )
            Button(
                onClick = { advanced = true },
                modifier = Modifier.testTag("advance_button")
            ) { Text("Advance") }
            Text(fixtureStatus(advanced), Modifier.testTag("status"))
            Surface(Modifier.fillMaxWidth().height(160.dp).testTag("media_fixture")) {
                Box(contentAlignment = Alignment.Center) { Text("Media fixture") }
            }
            Surface(
                modifier = Modifier.fillMaxWidth().testTag("glass_fallback"),
                color = MaterialTheme.colorScheme.surface.copy(alpha = 0.88f),
                tonalElevation = 6.dp
            ) { Text("Glass fallback", Modifier.padding(20.dp)) }
        }
    }
}
`;
}

function themeContents(packageName: string, projectName: string): string {
  return `package ${packageName}.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable

@Composable
fun ${projectName}Theme(content: @Composable () -> Unit) {
    MaterialTheme(content = content)
}
`;
}

function unitTestContents(packageName: string, projectName: string): string {
  return `package ${packageName}

import org.junit.Assert.assertEquals
import org.junit.Test

class ${projectName}UnitTest {
    @Test
    fun fixtureStatus_mapsBothStates() {
        assertEquals("Ready", fixtureStatus(false))
        assertEquals("Advanced", fixtureStatus(true))
    }
}
`;
}

function instrumentedTestContents(packageName: string, projectName: string): string {
  return `package ${packageName}

import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ${projectName}InstrumentedTest {
    @get:Rule
    val composeRule = createAndroidComposeRule<MainActivity>()

    @Test
    fun acceptanceFixture_advances() {
        composeRule.onNodeWithTag("title").assertExists()
        composeRule.onNodeWithTag("name_input").performTextInput("Codex")
        composeRule.onNodeWithTag("advance_button").performClick()
        composeRule.onNodeWithText("Advanced").assertExists()
    }
}
`;
}

function generateTemplates(
  root: string,
  input: ScaffoldComposeAppInput,
  packageName: string,
  recordOwnership: (ownedPath: OwnedPath) => void,
  assertOwnership: () => void
): void {
  const packagePath = packageName.split('.').join('/');
  const title = humanizeProjectName(input.projectName);
  const write = (path: string, contents: string): void => {
    assertOwnership();
    writeTemplate(root, path, contents, recordOwnership);
    assertOwnership();
  };

  write(
    '.gitignore',
    '.gradle/\n.idea/\n*.iml\nlocal.properties\n/build/\n/app/build/\n'
  );
  write(
    'settings.gradle.kts',
    `pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories { google(); mavenCentral() }
}
rootProject.name = "${input.projectName}"
include(":app")
`
  );
  write(
    'build.gradle.kts',
    `plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.compose.compiler) apply false
}
`
  );
  write(
    'gradle.properties',
    'org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8\nandroid.useAndroidX=true\nkotlin.code.style=official\n'
  );
  write('gradle/libs.versions.toml', catalogContents());
  write('app/build.gradle.kts', appBuildContents(input.applicationId, packageName));
  write(
    'app/src/main/AndroidManifest.xml',
    `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="@string/app_name" android:theme="@style/Theme.${input.projectName}">
        <activity android:name=".MainActivity" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`
  );
  write(
    'app/src/main/res/values/strings.xml',
    `<resources>\n    <string name="app_name">${title}</string>\n</resources>\n`
  );
  write(
    'app/src/main/res/values/themes.xml',
    `<resources>\n    <style name="Theme.${input.projectName}" parent="android:style/Theme.Material.Light.NoActionBar" />\n</resources>\n`
  );
  write(`app/src/main/java/${packagePath}/MainActivity.kt`, mainActivityContents(packageName, input.projectName));
  write(
    `app/src/main/java/${packagePath}/ui/theme/Theme.kt`,
    themeContents(packageName, input.projectName)
  );
  write(
    `app/src/test/java/${packagePath}/${input.projectName}UnitTest.kt`,
    unitTestContents(packageName, input.projectName)
  );
  write(
    `app/src/androidTest/java/${packagePath}/${input.projectName}InstrumentedTest.kt`,
    instrumentedTestContents(packageName, input.projectName)
  );
}

function listFiles(root: string): string[] {
  const files: string[] = [];

  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory).sort()) {
      const path = join(directory, entry);
      if (lstatSync(path).isDirectory()) {
        visit(path);
      } else {
        files.push(relative(root, path).split(sep).join('/'));
      }
    }
  };

  visit(root);
  return files.sort();
}

function expectedTreeEntries(files: string[]): string[] {
  const entries = new Set(files);

  for (const file of files) {
    const parentParts = dirname(file).split('/').filter((part) => part !== '.');
    for (let index = 1; index <= parentParts.length; index += 1) {
      entries.add(`${parentParts.slice(0, index).join('/')}/`);
    }
  }

  return [...entries].sort();
}

function expectedDirectories(files: string[]): string[] {
  return expectedTreeEntries(files)
    .filter((entry) => entry.endsWith('/'))
    .map((entry) => entry.slice(0, -1))
    .sort((left, right) => {
      const depthDifference = left.split('/').length - right.split('/').length;
      return depthDifference !== 0 ? depthDifference : left.localeCompare(right);
    });
}

function listTreeEntries(root: string): string[] {
  const entries: string[] = [];

  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory).sort()) {
      const path = join(directory, entry);
      const relativePath = relative(root, path).split(sep).join('/');
      if (lstatSync(path).isDirectory()) {
        entries.push(`${relativePath}/`);
        visit(path);
      } else {
        entries.push(relativePath);
      }
    }
  };

  visit(root);
  return entries.sort();
}

interface OwnedPath {
  path: string;
  dev: bigint;
  ino: bigint;
  kind: 'file' | 'directory';
}

type OwnedPathRegistry = ReadonlyMap<string, OwnedPath>;

function captureOwnedPath(path: string, kind: OwnedPath['kind']): OwnedPath {
  const identity = scaffoldFileSystem.capturePathIdentity(path);
  return { path, dev: identity.dev, ino: identity.ino, kind };
}

function createOwnedDirectory(path: string, ownedPaths: OwnedPath[]): OwnedPath {
  const identity = scaffoldFileSystem.createOwnedDirectory(path);
  const ownedDirectory: OwnedPath = {
    path,
    dev: identity.dev,
    ino: identity.ino,
    kind: 'directory'
  };
  ownedPaths.push(ownedDirectory);
  const observedDirectory = captureOwnedPath(path, 'directory');
  if (
    observedDirectory.dev !== ownedDirectory.dev ||
    observedDirectory.ino !== ownedDirectory.ino ||
    !matchesOwnedPath(ownedDirectory)
  ) {
    throw collisionError(`Directory identity changed immediately after creation: ${path}`);
  }
  return ownedDirectory;
}

function matchesOwnedPath(ownedPath: OwnedPath): boolean {
  try {
    const stats = lstatSync(ownedPath.path, { bigint: true });
    const kindMatches = ownedPath.kind === 'file' ? stats.isFile() : stats.isDirectory();
    return kindMatches && stats.dev === ownedPath.dev && stats.ino === ownedPath.ino;
  } catch {
    return false;
  }
}

function rollbackOwnedPaths(ownedPaths: OwnedPath[]): void {
  for (const ownedPath of [...ownedPaths].reverse()) {
    if (!matchesOwnedPath(ownedPath)) {
      continue;
    }

    try {
      if (ownedPath.kind === 'file') {
        unlinkSync(ownedPath.path);
      } else {
        rmdirSync(ownedPath.path);
      }
    } catch {
      // Preserve paths that changed or gained external content during rollback.
    }
  }
}

function trackKnownStagingFiles(
  staging: string,
  files: string[],
  ownedPaths: OwnedPath[],
  trackedPaths: Set<string>
): void {
  for (const file of files) {
    const path = join(staging, file);
    if (trackedPaths.has(path)) {
      continue;
    }

    try {
      const stats = lstatSync(path, { bigint: true });
      if (!stats.isSymbolicLink() && stats.isFile()) {
        ownedPaths.push({ path, dev: stats.dev, ino: stats.ino, kind: 'file' });
        trackedPaths.add(path);
      }
    } catch {
      // Missing or uncertain paths are deliberately not adopted for cleanup.
    }
  }
}

function removeOwnedTreeBestEffort(root: OwnedPath, ownershipBoundary: OwnedPath): void {
  // This private cache namespace belongs to the selected runner; symlinks remain untrusted.
  const removeEntry = (ownedPath: OwnedPath): void => {
    if (!matchesOwnedPath(ownershipBoundary) || !matchesOwnedPath(ownedPath)) {
      return;
    }

    try {
      const stats = lstatSync(ownedPath.path, { bigint: true });
      if (stats.isSymbolicLink()) {
        return;
      }

      if (stats.isDirectory()) {
        for (const entry of readdirSync(ownedPath.path)) {
          if (!matchesOwnedPath(ownershipBoundary) || !matchesOwnedPath(ownedPath)) {
            return;
          }
          const childPath = join(ownedPath.path, entry);
          const childStats = lstatSync(childPath, { bigint: true });
          if (childStats.isSymbolicLink()) {
            continue;
          }
          removeEntry({
            path: childPath,
            dev: childStats.dev,
            ino: childStats.ino,
            kind: childStats.isDirectory() ? 'directory' : 'file'
          });
        }

        if (matchesOwnedPath(ownershipBoundary) && matchesOwnedPath(ownedPath)) {
          rmdirSync(ownedPath.path);
        }
        return;
      }

      if (
        stats.isFile() &&
        ownedPath.kind === 'file' &&
        matchesOwnedPath(ownershipBoundary) &&
        matchesOwnedPath(ownedPath)
      ) {
        unlinkSync(ownedPath.path);
      }
    } catch {
      // Best effort only. Preserve anything whose identity or contents are uncertain.
    }
  };

  if (root.kind === 'directory') {
    removeEntry(root);
  }
}

function collisionError(message: string): NodeJS.ErrnoException {
  const error = new Error(message) as NodeJS.ErrnoException;
  error.code = 'EEXIST';
  return error;
}

function assertOwnedPathIdentities(
  rootIdentity: OwnedPath,
  ownedPaths: OwnedPath[],
  message: string
): void {
  if (!matchesOwnedPath(rootIdentity) || !ownedPaths.every(matchesOwnedPath)) {
    throw collisionError(message);
  }
}

function assertMaterializationIdentities(rootIdentity: OwnedPath, ownedPaths: OwnedPath[]): void {
  assertOwnedPathIdentities(
    rootIdentity,
    ownedPaths,
    'A scaffold path changed identity while it was being materialized.'
  );
}

function setOwnedFileMode(ownedFile: OwnedPath, mode: number): void {
  let descriptor: number | undefined;

  try {
    descriptor = scaffoldFileSystem.openExistingFile(ownedFile.path);
    const descriptorMetadata = scaffoldFileSystem.inspectDescriptor(descriptor);
    if (
      !descriptorMetadata.isFile ||
      descriptorMetadata.dev !== ownedFile.dev ||
      descriptorMetadata.ino !== ownedFile.ino ||
      !matchesOwnedPath(ownedFile)
    ) {
      throw collisionError(`Owned file changed before mode update: ${ownedFile.path}`);
    }
    scaffoldFileSystem.preserveMode(descriptor, mode);
    const finalDescriptorMetadata = scaffoldFileSystem.inspectDescriptor(descriptor);
    if (
      !finalDescriptorMetadata.isFile ||
      finalDescriptorMetadata.dev !== ownedFile.dev ||
      finalDescriptorMetadata.ino !== ownedFile.ino
    ) {
      throw collisionError(`Owned file changed during mode update: ${ownedFile.path}`);
    }
  } finally {
    if (descriptor !== undefined) {
      scaffoldFileSystem.closeDescriptor(descriptor);
    }
  }

  if (!matchesOwnedPath(ownedFile)) {
    throw collisionError(`Owned file changed after mode update: ${ownedFile.path}`);
  }
}

function readOwnedSourceFile(
  sourcePath: string,
  registeredSource: OwnedPath | undefined
): { contents: Buffer; mode: number } {
  if (!registeredSource || registeredSource.kind !== 'file') {
    throw new Error(`Staged scaffold source has no registered regular-file identity: ${sourcePath}`);
  }

  let descriptor: number | undefined;
  let source: { contents: Buffer; mode: number } | undefined;

  try {
    descriptor = scaffoldFileSystem.openExistingFile(sourcePath);
    const metadata = scaffoldFileSystem.inspectDescriptor(descriptor);
    if (
      !metadata.isFile ||
      metadata.dev !== registeredSource.dev ||
      metadata.ino !== registeredSource.ino ||
      !matchesOwnedPath(registeredSource)
    ) {
      throw new Error(`Staged scaffold source identity changed before materialization: ${sourcePath}`);
    }

    const contents = scaffoldFileSystem.readDescriptor(descriptor);
    const finalMetadata = scaffoldFileSystem.inspectDescriptor(descriptor);
    if (
      !finalMetadata.isFile ||
      finalMetadata.dev !== registeredSource.dev ||
      finalMetadata.ino !== registeredSource.ino
    ) {
      throw new Error(`Staged scaffold source descriptor changed during materialization: ${sourcePath}`);
    }

    source = { contents, mode: Number(metadata.mode & 0o777n) };
  } finally {
    if (descriptor !== undefined) {
      scaffoldFileSystem.closeDescriptor(descriptor);
    }
  }

  if (!source || !matchesOwnedPath(registeredSource)) {
    throw new Error(`Staged scaffold source identity changed after descriptor read: ${sourcePath}`);
  }

  return source;
}

function materializeScaffoldFiles(
  staging: string,
  destination: string,
  files: string[],
  stagingOwnership: OwnedPathRegistry,
  destinationExisted: boolean,
  expectedRootIdentity?: { dev: bigint; ino: bigint }
): Failure | null {
  const createdDirectories = new Set<string>();
  const ownedPaths: OwnedPath[] = [];
  let rootIdentity: OwnedPath;

  try {
    if (!destinationExisted) {
      rootIdentity = createOwnedDirectory(destination, ownedPaths);
    } else {
      const rootStats = lstatSync(destination);
      if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
        throw collisionError(`Destination changed before scaffold materialization: ${destination}`);
      }
      rootIdentity = captureOwnedPath(destination, 'directory');
      if (
        !expectedRootIdentity ||
        rootIdentity.dev !== expectedRootIdentity.dev ||
        rootIdentity.ino !== expectedRootIdentity.ino
      ) {
        throw collisionError(`Destination identity changed before scaffold materialization: ${destination}`);
      }
    }

    for (const file of [...files].sort()) {
      const parentParts = dirname(file).split('/').filter((part) => part !== '.');
      let parent = destination;

      for (const part of parentParts) {
        parent = join(parent, part);
        if (!createdDirectories.has(parent)) {
          assertMaterializationIdentities(rootIdentity, ownedPaths);
          const ownedDirectory = createOwnedDirectory(parent, ownedPaths);
          createdDirectories.add(parent);
          assertMaterializationIdentities(rootIdentity, ownedPaths);
        }
      }

      assertMaterializationIdentities(rootIdentity, ownedPaths);
      const sourcePath = join(staging, file);
      const outputPath = join(destination, file);
      const { contents, mode } = readOwnedSourceFile(
        sourcePath,
        stagingOwnership.get(sourcePath)
      );
      let descriptor: number | undefined;
      let ownedFile: OwnedPath | undefined;

      try {
        descriptor = scaffoldFileSystem.openExclusiveFile(outputPath, mode);
        const descriptorIdentity = scaffoldFileSystem.captureDescriptorIdentity(descriptor);
        ownedFile = {
          path: outputPath,
          dev: descriptorIdentity.dev,
          ino: descriptorIdentity.ino,
          kind: 'file'
        };
        ownedPaths.push(ownedFile);
        scaffoldFileSystem.writeDescriptor(descriptor, contents);
        scaffoldFileSystem.preserveMode(descriptor, mode);
        const finalDescriptorIdentity = scaffoldFileSystem.captureDescriptorIdentity(descriptor);
        if (
          finalDescriptorIdentity.dev !== ownedFile.dev ||
          finalDescriptorIdentity.ino !== ownedFile.ino
        ) {
          throw collisionError(`Scaffold descriptor changed identity during materialization: ${file}`);
        }
      } finally {
        if (descriptor !== undefined) {
          scaffoldFileSystem.closeDescriptor(descriptor);
        }
      }

      if (!ownedFile) {
        throw new Error(`Could not establish ownership for scaffold file: ${file}`);
      }
      if (!matchesOwnedPath(ownedFile)) {
        throw collisionError(`Scaffold file changed identity during materialization: ${file}`);
      }
    }

    if (JSON.stringify(listTreeEntries(destination)) !== JSON.stringify(expectedTreeEntries(files))) {
      throw collisionError('Unexpected content appeared while the scaffold was being materialized.');
    }

    assertMaterializationIdentities(rootIdentity, ownedPaths);

    return null;
  } catch (error) {
    rollbackOwnedPaths(ownedPaths);
    const message = error instanceof Error ? error.message : String(error);
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST') {
      return destinationFailure(destination, `Destination changed during scaffold materialization: ${message}`);
    }
    return fail('COMMAND_FAILED', COMMAND, null, '', message);
  }
}

function promoteScaffold(
  staging: string,
  destination: string,
  files: string[],
  stagingOwnership: OwnedPathRegistry,
  initialInspection: DestinationInspection
): Failure | null {
  const inspection = inspectDestination(destination);
  if (inspection.failure) {
    return inspection.failure;
  }
  if (!initialInspection.exists && inspection.exists) {
    return destinationFailure(destination, `Destination appeared after the initial safety check: ${destination}`);
  }
  if (initialInspection.exists) {
    if (!inspection.exists) {
      return destinationFailure(destination, `Destination disappeared after the initial safety check: ${destination}`);
    }
    if (
      !initialInspection.identity ||
      !inspection.identity ||
      initialInspection.identity.dev !== inspection.identity.dev ||
      initialInspection.identity.ino !== inspection.identity.ino
    ) {
      return destinationFailure(destination, `Destination identity changed after the initial safety check: ${destination}`);
    }
  }

  return materializeScaffoldFiles(
    staging,
    destination,
    files,
    stagingOwnership,
    inspection.exists,
    initialInspection.identity
  );
}

export async function scaffoldComposeApp(
  input: ScaffoldComposeAppInput,
  run: ScaffoldCommandRunner = runCommand,
  gradleDependencies: ScaffoldGradleDependencies = {
    env: process.env,
    pathExists: existsSync,
    platform: process.platform
  }
): Promise<Success<{ destination: string; files: string[]; versions: ScaffoldVersions }> | Failure> {
  const validationProblem = validateInput(input);
  if (validationProblem) {
    return validationProblem;
  }

  const destination = resolve(input.destination);
  const destinationInspection = inspectDestination(destination);
  if (destinationInspection.failure) {
    return destinationInspection.failure;
  }

  const packageName = input.packageName ?? input.applicationId;
  const packagePath = packageName.split('.').join('/');
  const files = expectedFiles(packagePath, input.projectName);
  let stagingPath: string | undefined;
  let stagingOwnership: OwnedPath | undefined;
  let gradleCacheOwnership: OwnedPath | undefined;
  const stagingOwnedPaths: OwnedPath[] = [];
  const trackedStagingPaths = new Set<string>();

  try {
    mkdirSync(dirname(destination), { recursive: true });
    const createdStaging = scaffoldFileSystem.createStagingDirectory(`${destination}.tmp-`);
    stagingPath = createdStaging.path;
    stagingOwnership = {
      path: stagingPath,
      dev: createdStaging.identity.dev,
      ino: createdStaging.identity.ino,
      kind: 'directory'
    };
    stagingOwnedPaths.push(stagingOwnership);
    trackedStagingPaths.add(stagingPath);
    if (!matchesOwnedPath(stagingOwnership)) {
      throw collisionError('Staging directory identity changed before scaffold generation.');
    }
    for (const directory of expectedDirectories(files)) {
      assertOwnedPathIdentities(
        stagingOwnership,
        stagingOwnedPaths,
        'Staging directory identity changed during scaffold directory creation.'
      );
      const directoryPath = join(stagingPath, directory);
      createOwnedDirectory(directoryPath, stagingOwnedPaths);
      trackedStagingPaths.add(directoryPath);
      assertOwnedPathIdentities(
        stagingOwnership,
        stagingOwnedPaths,
        'Staging directory identity changed during scaffold directory creation.'
      );
    }
    const recordStagingOwnership = (ownedPath: OwnedPath): void => {
      if (!trackedStagingPaths.has(ownedPath.path)) {
        stagingOwnedPaths.push(ownedPath);
        trackedStagingPaths.add(ownedPath.path);
      }
    };
    const assertTemplateOwnership = (): void => {
      assertOwnedPathIdentities(
        stagingOwnership!,
        stagingOwnedPaths,
        'Staging directory identity changed during template generation.'
      );
    };
    generateTemplates(
      stagingPath,
      input,
      packageName,
      recordStagingOwnership,
      assertTemplateOwnership
    );
    trackKnownStagingFiles(stagingPath, files, stagingOwnedPaths, trackedStagingPaths);
    const gradleCachePath = join(stagingPath, '.gradle');
    assertOwnedPathIdentities(
      stagingOwnership,
      stagingOwnedPaths,
      'Staging directory identity changed before Gradle cache creation.'
    );
    gradleCacheOwnership = createOwnedDirectory(gradleCachePath, stagingOwnedPaths);
    trackedStagingPaths.add(gradleCachePath);
    assertOwnedPathIdentities(
      stagingOwnership,
      stagingOwnedPaths,
      'Staging directory identity changed during Gradle cache creation.'
    );

    const wrapper = await run(
      resolveGradleExecutable(gradleDependencies),
      ['wrapper', '--gradle-version', SCAFFOLD_VERSIONS.gradle, '--distribution-type', 'bin'],
      { cwd: stagingPath, timeoutMs: 120_000, classificationOnFailure: 'GRADLE_BUILD_FAILED' }
    );
    if (matchesOwnedPath(stagingOwnership)) {
      trackKnownStagingFiles(stagingPath, files, stagingOwnedPaths, trackedStagingPaths);
    }
    assertOwnedPathIdentities(
      stagingOwnership,
      stagingOwnedPaths,
      'Staging path identity changed while Gradle was running.'
    );
    if (!wrapper.ok) {
      return wrapper;
    }

    removeOwnedTreeBestEffort(gradleCacheOwnership, stagingOwnership);
    if (!matchesOwnedPath(stagingOwnership)) {
      throw collisionError('Staging directory identity changed during cache cleanup.');
    }
    const gradlewPath = join(stagingPath, 'gradlew');
    const gradlewOwnership = stagingOwnedPaths.find(
      (ownedPath) => ownedPath.path === gradlewPath && ownedPath.kind === 'file'
    );
    if (!gradlewOwnership) {
      throw collisionError('Generated Gradle wrapper was not an owned regular file.');
    }
    setOwnedFileMode(gradlewOwnership, 0o755);

    const actualFiles = listFiles(stagingPath);
    if (JSON.stringify(actualFiles) !== JSON.stringify(files)) {
      return fail(
        'COMMAND_FAILED',
        COMMAND,
        null,
        actualFiles.join('\n'),
        `Generated scaffold file set did not match the locked template. Expected: ${files.join(', ')}`
      );
    }

    const stagingOwnershipRegistry = new Map(
      stagingOwnedPaths.map((ownedPath) => [ownedPath.path, ownedPath] as const)
    );
    const promotionProblem = promoteScaffold(
      stagingPath,
      destination,
      files,
      stagingOwnershipRegistry,
      destinationInspection
    );
    if (promotionProblem) {
      return promotionProblem;
    }

    return ok({ destination, files, versions: SCAFFOLD_VERSIONS });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail('COMMAND_FAILED', COMMAND, null, '', message);
  } finally {
    if (gradleCacheOwnership && stagingOwnership) {
      removeOwnedTreeBestEffort(gradleCacheOwnership, stagingOwnership);
    }
    rollbackOwnedPaths(stagingOwnedPaths);
  }
}
