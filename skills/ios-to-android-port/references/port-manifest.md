# Port Manifest

Create the manifest at `<outputDir>/ports/<portId>/port-manifest.yaml` by default, where `outputDir` is the explicit session output directory. Do not place a manifest in either product repository unless the user asks. Do not create an empty manifest for an Android-only new-project workflow.

Use this complete lightweight template:

```yaml
portVersion: 1
portId: dokilabs-settings-detail
source:
  root: /absolute/path/to/frontend2/IOS
  evidenceMode: build-ios-apps # or supplied-screenshots
  device: iPhone simulator name
target:
  root: /absolute/path/to/temporary/android/project
  avdName: phase2_api36
  orientation: portrait
  locale: ko-KR
  theme: light
  fontScale: 1.0
slices:
  - id: settings-detail
    sourceFiles: []
    sourceStates:
      - id: settings-detail-initial
        artifact: /absolute/path/to/source-initial.png
      - id: settings-detail-scrolled
        artifact: /absolute/path/to/source-scrolled.png
    appOwned:
      layout: []
      color: []
      typography: []
      content: []
      motion: []
    platformOwned: []
    implementationFiles: []
    interactions: []
    liquidGlass: not-present # not-present | required | fallback
    verification:
      build: pending
      launch: pending
      initialArtifact: null
      interactedArtifact: null
      hierarchyArtifacts: []
    intentionalDifferences: []
```

Keep source and target roots and artifact entries absolute. Start with one slice. Put the initial and interacted hierarchy paths in `hierarchyArtifacts` in state order, and update verification values only from fresh runtime evidence. Record Android-native substitutions and omissions in `intentionalDifferences` with reasons; do not add a pixel score or threshold as an advance gate.
