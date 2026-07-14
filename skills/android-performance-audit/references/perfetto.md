# Perfetto Capture

Use a bounded duration (1–120 seconds), explicit device and package, simple
unique categories, and an absolute output directory outside the project. The
capture uses a unique remote temporary path, pulls one nonempty trace, and
best-effort removes the remote file.

Keep the trace when parsing or later session work fails. The result is trace
metadata and a path for Perfetto UI investigation; it does not perform
automated root-cause analysis.
