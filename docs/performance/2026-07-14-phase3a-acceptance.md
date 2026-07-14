# Phase 3A Performance Acceptance Record

Date: 2026-07-14

## Status

Static contract verification passed on 2026-07-14: `npm --prefix mcp-server
test` completed **35 files / 506 passed / 1 skipped**, and `npm --prefix
mcp-server run build` completed successfully. Skill validation, plugin
validation, acceptance-script help checks, and `git diff --check` also passed.
Fixture and physical-device acceptance are deliberately **not claimed as
passed** in this record unless their explicit prerequisites and sanitized
artifact manifests exist.

## Accepted Evidence Boundaries

- Unit and MCP-contract tests exercise configuration, device qualification,
  strict Gradle inspection, create-only setup safety, session status handling,
  symlink-resolved artifact containment, secret masking, bounded Perfetto
  commands, AndroidX host-JSON and Baseline Profile evidence parsing/create-only
  copying, baseline preview, and the 44-tool registry.
- `npm --prefix mcp-server run performance:fixture -- --help` verified the
  fixture runner's explicit-input and fixture-only contract. It requires an
  existing project, named managed AVD, and absent absolute external output
  path; it does not treat an AVD as a quantitative result.
- `npm --prefix mcp-server run performance:live -- --help` verified the live
  runner's explicit physical-device/output contract. It rejects emulator IDs
  and does not create or update a baseline.
- `adb devices -l` returned no attached devices. No device serials or raw
  command output are recorded here.

## External Acceptance Preconditions

| Gate | Actual status | Evidence / action |
| --- | --- | --- |
| Managed-AVD fixture | Not executed | An AVD may be used only for fixture mechanics. Use `PERFORMANCE_PROJECT`, `PERFORMANCE_AVD_NAME`, and `PERFORMANCE_OUTPUT_DIR` with `npm --prefix mcp-server run performance:fixture`. Existing Gradle patches must be manually reviewed/applied first; JDK 17 plus Android SDK/alpha artifacts must compile the generated Java harness. |
| Fixed physical-device session | Not executed | No selected physical Android device was connected during this work. Use an explicitly selected device plus external empty output with `npm --prefix mcp-server run performance:live`; then run `run_performance_session`. |
| Quantitative pass/regression | Not claimed | Requires a compatible reviewed baseline, physical-device qualification, Macrobenchmark/Profile evidence, and any configured nonempty Perfetto trace. |

## Artifact Policy

Retained raw traces, copied AndroidX JSON reports, Gradle/JUnit output, command
tails, and manifests belong only below the external requested output directory.
AndroidX may create transient standard `build/` outputs while Gradle runs; the
plugin does not treat those as source and retains its accepted report copy
externally. This repository intentionally stores no raw acceptance artifacts,
device serials, benchmark values, or trace files.
The target project's reviewed `.android-performance/config.json` is versioned;
it contains no raw output or serials.
