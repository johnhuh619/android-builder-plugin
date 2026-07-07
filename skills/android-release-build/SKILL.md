---
name: android-release-build
description: Prepare Native Android release APK and AAB builds with signing, versioning, R8, mapping, and bundle validation guidance.
---

# Android Release Build

This skill is a Phase 4 expansion point. In Phase 1, use it for high-level review only. Do not modify signing credentials or release secrets.

## Guidance

- Keep signing material out of source control.
- Verify versionCode, versionName, minSdk, targetSdk, and release artifact paths.
- Preserve mapping files when R8 or ProGuard is enabled.
