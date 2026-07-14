# Performance Configuration

`.android-performance/config.json` is versioned project input. It declares one
target module/variant/application ID, a physical-device policy, selector-based
startup or journey scenarios, relative metric thresholds, and device-specific
baseline aggregates. Selectors need at least one resource ID, content
description, text, or class; coordinate-only actions are rejected.

Scenario IDs must be safe Gradle/artifact identifiers (`A-Z`, `a-z`, digits,
dot, underscore, and hyphen). The generic generated harness preserves launch
mode, idle timeout, and swipe distance; it deliberately rejects custom launch
activities, launch timeouts, and swipe-duration overrides rather than silently
approximating them.

Never place a device serial, trace path, raw command output, secrets, or
unbounded benchmark payload in this file. A baseline key contains fingerprint,
ABI, SDK, display, scenario, target, and metric names—not a serial number.
