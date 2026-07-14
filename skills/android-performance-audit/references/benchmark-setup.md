# Benchmark Setup

The only automatic compatibility row is Gradle 9.1.0, AGP 9.0.1, JDK 17, and
Benchmark/Baseline Profile plugin `1.5.0-alpha07`, with ProfileInstaller
`1.4.1`. The generated `:performance-benchmark` module is plugin-owned and
uses `com.android.test`, `androidx.baselineprofile`, Macrobenchmark, and a
config-backed UI Automator Java harness.

The generated harness has separate Macrobenchmark and Baseline Profile rules.
The matching Gradle tasks filter `androidx.benchmark.enabledRules` so only the
requested rule type runs. Target setup sets `baselineProfile.saveInSrc` to
`false`; profile output remains a Gradle intermediate unless a human explicitly
reviews and commits a source-profile workflow. A successful session accepts it
only after its reported regular file below the target `build/` tree is copied
create-only to the external evidence directory.

Inspection accepts only its closed static KTS/Groovy grammar. A plan is
read-only. Node/POSIX cannot atomically replace or delete a pathname conditioned
on its inspected inode, so plans touching an existing Gradle or config file are
manual-only exact previews. Automatic application is limited to revalidated
O_EXCL creations.
