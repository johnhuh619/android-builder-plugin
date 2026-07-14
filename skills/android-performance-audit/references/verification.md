# Verification Levels

Run static tests, TypeScript build, plugin validation, and skill validation for
every change. A managed AVD fixture may prove inspection, manual reviewed
setup, build routing, lint routing, and external-artifact boundaries. It must
be labelled fixture-only.

Live acceptance additionally needs a fixed selected physical device, a
compatible baseline, Macrobenchmark and Baseline Profile evidence, a nonempty
Perfetto trace when configured, and a sanitized manifest/summary. If hardware
is unavailable, record that missing prerequisite rather than claiming success.
