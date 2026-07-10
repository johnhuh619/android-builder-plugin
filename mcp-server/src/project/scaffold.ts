import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { temporarySibling, removeArtifactBestEffort } from '../shared/artifact.js';
import { runCommand } from '../shared/command.js';
import { fail, ok, type Failure, type Success } from '../shared/result.js';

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
  failure: Failure | null;
}

interface ScaffoldMaterializationHooks {
  beforeFileMaterialization?: (relativePath: string, outputPath: string) => void;
  afterFileMaterialization?: (relativePath: string, outputPath: string) => void;
  afterDirectoryMaterialization?: (relativePath: string, outputPath: string) => void;
}

function inspectDestination(destination: string): DestinationInspection {
  try {
    const stats = lstatSync(destination);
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
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return { exists: false, failure: null };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { exists: true, failure: destinationFailure(destination, message) };
  }

  return { exists: true, failure: null };
}

function humanizeProjectName(projectName: string): string {
  return projectName.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
}

function expectedFiles(packagePath: string, projectName: string): string[] {
  return EXPECTED_FILES.map((path) =>
    path.replace('{packagePath}', packagePath).replace('{projectName}', projectName)
  ).sort();
}

function writeTemplate(root: string, path: string, contents: string): void {
  const outputPath = join(root, path);
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, contents, { encoding: 'utf8', flag: 'wx' });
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
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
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

import androidx.compose.ui.test.assertExists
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

function generateTemplates(root: string, input: ScaffoldComposeAppInput, packageName: string): void {
  const packagePath = packageName.split('.').join('/');
  const title = humanizeProjectName(input.projectName);

  writeTemplate(
    root,
    '.gitignore',
    '.gradle/\n.idea/\n*.iml\nlocal.properties\n/build/\n/app/build/\n'
  );
  writeTemplate(
    root,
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
  writeTemplate(
    root,
    'build.gradle.kts',
    `plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.compose.compiler) apply false
}
`
  );
  writeTemplate(
    root,
    'gradle.properties',
    'org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8\nandroid.useAndroidX=true\nkotlin.code.style=official\n'
  );
  writeTemplate(root, 'gradle/libs.versions.toml', catalogContents());
  writeTemplate(root, 'app/build.gradle.kts', appBuildContents(input.applicationId, packageName));
  writeTemplate(
    root,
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
  writeTemplate(
    root,
    'app/src/main/res/values/strings.xml',
    `<resources>\n    <string name="app_name">${title}</string>\n</resources>\n`
  );
  writeTemplate(
    root,
    'app/src/main/res/values/themes.xml',
    `<resources>\n    <style name="Theme.${input.projectName}" parent="android:style/Theme.Material.Light.NoActionBar" />\n</resources>\n`
  );
  writeTemplate(root, `app/src/main/java/${packagePath}/MainActivity.kt`, mainActivityContents(packageName, input.projectName));
  writeTemplate(
    root,
    `app/src/main/java/${packagePath}/ui/theme/Theme.kt`,
    themeContents(packageName, input.projectName)
  );
  writeTemplate(
    root,
    `app/src/test/java/${packagePath}/${input.projectName}UnitTest.kt`,
    unitTestContents(packageName, input.projectName)
  );
  writeTemplate(
    root,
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

function captureOwnedPath(path: string, kind: OwnedPath['kind']): OwnedPath {
  const stats = lstatSync(path, { bigint: true });
  return { path, dev: stats.dev, ino: stats.ino, kind };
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

function collisionError(message: string): NodeJS.ErrnoException {
  const error = new Error(message) as NodeJS.ErrnoException;
  error.code = 'EEXIST';
  return error;
}

function assertMaterializationIdentities(rootIdentity: OwnedPath, ownedPaths: OwnedPath[]): void {
  if (!matchesOwnedPath(rootIdentity) || !ownedPaths.every(matchesOwnedPath)) {
    throw collisionError('A scaffold path changed identity while it was being materialized.');
  }
}

function materializeScaffoldFiles(
  staging: string,
  destination: string,
  files: string[],
  destinationExisted: boolean,
  hooks: ScaffoldMaterializationHooks
): Failure | null {
  const createdDirectories = new Set<string>();
  const ownedPaths: OwnedPath[] = [];
  let rootIdentity: OwnedPath;

  try {
    if (!destinationExisted) {
      mkdirSync(destination);
      rootIdentity = captureOwnedPath(destination, 'directory');
      ownedPaths.push(rootIdentity);
    } else {
      const rootStats = lstatSync(destination);
      if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
        throw collisionError(`Destination changed before scaffold materialization: ${destination}`);
      }
      rootIdentity = captureOwnedPath(destination, 'directory');
    }

    for (const file of [...files].sort()) {
      const parentParts = dirname(file).split('/').filter((part) => part !== '.');
      let parent = destination;

      for (const part of parentParts) {
        parent = join(parent, part);
        if (!createdDirectories.has(parent)) {
          assertMaterializationIdentities(rootIdentity, ownedPaths);
          mkdirSync(parent);
          createdDirectories.add(parent);
          const ownedDirectory = captureOwnedPath(parent, 'directory');
          ownedPaths.push(ownedDirectory);
          hooks.afterDirectoryMaterialization?.(
            relative(destination, parent).split(sep).join('/'),
            parent
          );
          assertMaterializationIdentities(rootIdentity, ownedPaths);
        }
      }

      assertMaterializationIdentities(rootIdentity, ownedPaths);
      const sourcePath = join(staging, file);
      const outputPath = join(destination, file);
      const sourceStats = lstatSync(sourcePath, { bigint: true });
      if (!sourceStats.isFile()) {
        throw new Error(`Staged scaffold path is not a regular file: ${file}`);
      }
      const ownedFile: OwnedPath = {
        path: outputPath,
        dev: sourceStats.dev,
        ino: sourceStats.ino,
        kind: 'file'
      };

      hooks.beforeFileMaterialization?.(file, outputPath);
      linkSync(sourcePath, outputPath);
      ownedPaths.push(ownedFile);
      hooks.afterFileMaterialization?.(file, outputPath);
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
  hooks: ScaffoldMaterializationHooks
): Failure | null {
  const inspection = inspectDestination(destination);
  if (inspection.failure) {
    return inspection.failure;
  }

  return materializeScaffoldFiles(staging, destination, files, inspection.exists, hooks);
}

export async function scaffoldComposeApp(
  input: ScaffoldComposeAppInput,
  run: ScaffoldCommandRunner = runCommand,
  hooks: ScaffoldMaterializationHooks = {}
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
  const staging = temporarySibling(destination);

  try {
    mkdirSync(dirname(destination), { recursive: true });
    mkdirSync(staging);
    generateTemplates(staging, input, packageName);

    const wrapper = await run(
      'gradle',
      ['wrapper', '--gradle-version', SCAFFOLD_VERSIONS.gradle, '--distribution-type', 'bin'],
      { cwd: staging, timeoutMs: 120_000, classificationOnFailure: 'GRADLE_BUILD_FAILED' }
    );
    if (!wrapper.ok) {
      return wrapper;
    }

    rmSync(join(staging, '.gradle'), { recursive: true, force: true });
    if (process.platform !== 'win32') {
      chmodSync(join(staging, 'gradlew'), 0o755);
    }

    const actualFiles = listFiles(staging);
    if (JSON.stringify(actualFiles) !== JSON.stringify(files)) {
      return fail(
        'COMMAND_FAILED',
        COMMAND,
        null,
        actualFiles.join('\n'),
        `Generated scaffold file set did not match the locked template. Expected: ${files.join(', ')}`
      );
    }

    const promotionProblem = promoteScaffold(staging, destination, files, hooks);
    if (promotionProblem) {
      return promotionProblem;
    }

    return ok({ destination, files, versions: SCAFFOLD_VERSIONS });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail('COMMAND_FAILED', COMMAND, null, '', message);
  } finally {
    removeArtifactBestEffort(staging);
  }
}
