---
name: android-performance-audit
description: Audit Native Android startup, rendering, scrolling, and Compose performance with measurement-first workflows.
---

# Android Performance Audit

This skill is a Phase 3 expansion point. In Phase 1, use it for lightweight code review guidance only. Do not claim Perfetto, Macrobenchmark, or Baseline Profile evidence unless those tools were actually run.

## Guidance

- Start from a concrete user-visible slowdown.
- Separate startup, rendering, scrolling, I/O, and recomposition concerns.
- Prefer before-and-after measurements.
- Keep performance fixes scoped to the measured problem.
