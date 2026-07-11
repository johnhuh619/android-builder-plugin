# Template Contract

Use this contract only for a new project created by `scaffold_compose_app`. Existing projects keep the wrapper, module layout, dependency catalog, theme, and SDK policy reported by `detect_project`.

## Inputs

Pass explicit `destination`, `projectName`, and `applicationId`; pass `packageName` only when it differs. The destination must be missing or an empty real directory. Refuse symlinks, non-empty destinations, and destinations that change during creation.

## Locked Defaults

`SCAFFOLD_VERSIONS` is the source of truth. The generated defaults are exactly:

```text
Gradle 9.1.0
Android Gradle Plugin 9.0.1
Kotlin 2.2.10
Compose BOM 2026.04.01
Media3 1.10.1
compileSdk 36.1
targetSdk 36
minSdk 23
JDK 17
```

Do not resolve newer versions, substitute known-compatible versions, or apply these defaults as upgrades to an existing project.

## Transaction Boundary

Use `scaffold_compose_app` instead of creating templates or a Gradle wrapper manually. It stages the locked file set, validates wrapper generation, rechecks the destination, and then materializes the project. On failure it rolls back only paths it owns and preserves pre-existing or concurrently created content. Never imitate recovery by moving, deleting, merging, or emptying the destination.

Build the untouched generated project with its wrapper before changing tracked files or adding ported features. Do not install global Gradle to create or build it.

## Machine-Local Boundary

`local.properties`, environment variables, and untracked local configuration own machine paths and secrets; generated Gradle and Kotlin files never do. The scaffold does not generate `local.properties`. Never put credentials, signing material, SDK or JDK paths, user-home paths, tokens, or device identifiers in any generated tracked file.
