---
name: android-memory-leaks
description: Investigate Native Android memory growth, retained objects, lifecycle leaks, and LeakCanary findings.
---

# Android Memory Leaks

This skill is a Phase 3 expansion point. In Phase 1, use it for reasoning about leak risks and log evidence. Do not claim heap dump or LeakCanary proof unless those artifacts were produced.

## Guidance

- Identify the retained owner and expected lifecycle.
- Check Activity, Fragment, ViewModel, coroutine, listener, callback, and Context capture patterns.
- Preserve reproduction steps and evidence paths.
