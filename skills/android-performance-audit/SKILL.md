---
name: android-performance-audit
description: Use when measuring or reviewing Native Android startup and journey performance with explicit Macrobenchmark, Baseline Profile, device, and Perfetto evidence.
---

# Android Performance Audit

Use the typed Phase 3A workflow for evidence, not for speculative diagnosis.
Quantitative claims require one caller-selected physical Android device. An
emulator may validate fixture mechanics only; it is never a baseline or a
pass/regression gate. This skill does not perform automated root-cause analysis—open a captured trace in Perfetto for that work.

## Workflow

1. Call `inspect_performance_project` with an explicit project `cwd`.
2. If setup is needed, call `plan_performance_setup`; review every path and
   before/after value. Existing Gradle or config-file changes return a manual
   review route rather than an unsafe automatic overwrite. Use
   `apply_performance_setup` only for a still-valid create-only plan.
3. Select a physical device yourself, ensure it meets the reviewed policy, and
   call `run_performance_session` with explicit `cwd`, `deviceId`, and external
   absolute `outputDir`.
4. Use `capture_perfetto_trace` only with the same explicit project, device,
   package, bounded duration, and external output directory.
5. Treat `regressed` as a measured result, `inconclusive` as insufficient
   evidence, and `failed`/`blocked` as operational or policy stops. Do not
   replace a regression baseline.
6. Call `update_performance_baseline` only for an external `passed` summary.
   It currently returns an exact manual config patch when an existing config
   file would need replacement.

## Hard Stops

- Do not auto-select a device, use a session default, or call an emulator a
  quantitative result.
- Do not retain raw traces, command logs, benchmark output, or summaries
  inside the source tree. AndroidX transient `build/` products are expected;
  the accepted JSON report and plugin-authored evidence belong below the
  external output directory. Only reviewed `.android-performance/config.json`
  belongs in the project.
- Preserve user-owned benchmark modules, dynamic Gradle layouts, unknown
  catalog aliases, and partial setup. Follow the manual route instead.
- A nonempty trace is evidence for inspection, not proof of a root cause.

## References

- [Configuration](references/configuration.md)
- [Benchmark setup](references/benchmark-setup.md)
- [Device qualification](references/device-qualification.md)
- [Perfetto](references/perfetto.md)
- [Baselines](references/baselines.md)
- [Failures and recovery](references/failures-and-recovery.md)
- [Verification](references/verification.md)
