---
name: android-project-scaffolding
description: Use when entering an existing Native Android Gradle project, creating a new Jetpack Compose app, or preparing an empty Android destination for a port.
---

# Android Project Scaffolding

Establish a trustworthy project and toolchain baseline before feature work. For a new target, read the [Template contract](references/template-contract.md) before scaffolding.

## Route

1. Run `android_doctor` before changing project files. Use its discovered paths and versions; do not infer Android Studio, SDK, JDK, or Gradle locations from an installation method.
2. If Gradle files exist, run `detect_project`; preserve the existing wrapper, module layout, dependency catalog, theme, and SDK policy.
3. If the requested destination is missing or empty, call `scaffold_compose_app` with explicit `destination`, `projectName`, `applicationId`, and optional `packageName`.
4. Refuse a non-empty destination. Never move, rename, back up, delete, or merge its contents to force scaffolding.
5. Call `set_session_defaults` only after project, module, application ID, AVD, and output directory are known. Do not guess missing values or silently choose a device or AVD.
6. Build the untouched scaffold before feature work. Keep its tracked generated files unchanged until that build passes.

## Safety Gates

- In an existing project, detected choices win. The locked new-project defaults are not migration instructions; do not replace the wrapper, modules, catalog, theme, or SDK policy.
- For a new project, use `scaffold_compose_app` as the only transactional creator. Treat `SCAFFOLD_VERSIONS` as exact. Do not hand-write templates, generate another wrapper, install global Gradle, or substitute nearby versions. If scaffolding fails, stop and report the failure without clearing or salvaging the destination.
- Do not automatically accept SDK licenses or install Android Studio, SDK packages, a JDK, or Gradle. Report `android_doctor` findings and obtain explicit user approval before environment changes.
- `local.properties`, environment variables, and untracked local configuration own machine paths and secrets. Generated Gradle and Kotlin files never do, and no scaffold-generated tracked file may contain credentials or machine-specific paths. Keep `local.properties` local and untracked; it is not template output.
- Project entry ends after the clean scaffold build. Do not install or launch on whichever connected device happens to exist; any later runtime workflow must use an explicitly selected target.
