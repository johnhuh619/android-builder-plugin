# Task 6 Report: Register Browser Mirror MCP Tools

## Scope

Implemented Task 6 in the owned files only:

- `mcp-server/src/tools/handlers.ts`
- `mcp-server/src/index.ts`
- `mcp-server/test/smoke.test.ts`

Did not modify `mcp-server/src/mirror/browserMirror.ts`.

## Requirements Completed

1. Extended smoke coverage to validate the Phase 2 tool set, updating the existing bootstrap tool-list assertion instead of duplicating server creation coverage.
2. Added browser mirror MCP handler wrappers in `mcp-server/src/tools/handlers.ts`:
   - `handleStartBrowserMirror`
   - `handleGetBrowserMirrorStatus`
   - `handleStopBrowserMirror`
3. Registered the new MCP tools in `mcp-server/src/index.ts` after `stop_logcat` and before `capture_logcat`:
   - `start_browser_mirror`
   - `get_browser_mirror_status`
   - `stop_browser_mirror`

## TDD / Verification Notes

### Red step

Updated the smoke test expected tool list first, then ran:

```bash
npm --prefix mcp-server test -- smoke.test.ts
```

Result: failed as expected because these tools were not yet registered:

- `start_browser_mirror`
- `get_browser_mirror_status`
- `stop_browser_mirror`

### Green step

Implemented the handler wrappers and tool registrations, then reran:

```bash
npm --prefix mcp-server test -- smoke.test.ts
```

Result: `test/smoke.test.ts` passed.

## Required Commands from Brief

Ran:

```bash
npm --prefix mcp-server test
```

Result: passed.

- Test files: 10 passed
- Tests: 81 passed

Ran:

```bash
npm --prefix mcp-server run build
```

Result: failed outside the owned task files with an existing TypeScript error in:

- `mcp-server/src/mirror/browserMirror.ts:184`

Error observed:

```text
TS2345: Argument of type '{ deviceWidth: number; deviceHeight: number; ok: false; ... } | { ... }' is not assignable to parameter of type 'BrowserPoint'
```

This failure is in the previously added browser mirror implementation rather than in the MCP handler/registration wiring added for Task 6.

## Commit

Created commit:

- `826596c feat: register browser mirror tools`

## Final State

- Task 6 wiring changes are implemented.
- Smoke coverage reflects the Phase 2 browser mirror tool registrations.
- Full Vitest suite passes.
- TypeScript build is currently blocked by a preexisting compile issue in `mcp-server/src/mirror/browserMirror.ts`, which was outside the scoped ownership for this task.

## Follow-up Fix: Browser Mirror TypeScript Build Failure

Addressed the TypeScript build failure in `mcp-server/src/mirror/browserMirror.ts` by adding a local type guard for the tap payload parser result:

- Added `isTapBody(...)` to explicitly narrow `parseTapBody(...)` results to the successful tap-body shape.
- Updated `handleTapRequest(...)` to reject `Failure` results through that guard before spreading the parsed tap body into `mapBrowserPointToDevice(...)`.
- Kept malformed tap payload behavior unchanged so invalid JSON and invalid fields still return the existing `400` failure responses.

Verification commands and results:

```bash
npm --prefix mcp-server test -- browserMirror.test.ts
```

Result: passed, 8 tests passed.

```bash
npm --prefix mcp-server run build
```

Result: passed.
