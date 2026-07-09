# Task 4 Report: Add Binary Screencap Capture

## Scope
- Created `mcp-server/src/android/screencap.ts`
- Created `mcp-server/test/screencap.test.ts`

## TDD Flow
1. Wrote screencap tests first.
2. Ran the focused test command and confirmed the expected red state because `mcp-server/src/android/screencap.ts` did not exist yet.
3. Implemented the binary screencap helper.
4. Re-ran the focused test command and confirmed all tests passed.

## Verification
- Command: `npm --prefix mcp-server test -- screencap.test.ts`
- Result: `3 passed`

## Notes
- `buildScreencapArgs('emulator-5554')` returns `['-s', 'emulator-5554', 'exec-out', 'screencap', '-p']`.
- `captureScreencapPng(...)` returns PNG bytes on success and a `COMMAND_FAILED` result with stderr tail on adb failure.

## Concerns
- None.

## Review Fix
- Updated `mcp-server/src/android/screencap.ts` so the `COMMAND_TIMEOUT` path preserves buffered stderr instead of replacing it with the canned timeout string.
- Added a focused timeout test in `mcp-server/test/screencap.test.ts` using an injected fake spawn and fake timers to verify the stderr tail survives timeout.

## Verification
- Command: `npm --prefix mcp-server test -- screencap.test.ts`
- Result: `4 passed`
