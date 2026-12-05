import { fail, ok, type Failure, type Success } from '../shared/result.js';
import { centerOf, findUiElement, parseUiHierarchy, type UiNode, type UiQuery } from './ui.js';

export type WaitForUiState = 'visible' | 'gone';

export interface WaitForUiInput extends UiQuery {
  state?: WaitForUiState;
  timeoutMs?: number;
  pollIntervalMs?: number;
}

export interface WaitForUiDependencies {
  readHierarchy(): Promise<Success<{ xml: string }> | Failure>;
  now(): number;
  sleep(milliseconds: number): Promise<void>;
}

export interface WaitForUiResult {
  state: WaitForUiState;
  attempts: number;
  elapsedMs: number;
  element: UiNode | null;
  center: { x: number; y: number } | null;
  xml: string;
}

export const WAIT_FOR_UI_DEFAULT_TIMEOUT_MS = 10_000;
export const WAIT_FOR_UI_MAX_TIMEOUT_MS = 120_000;
export const WAIT_FOR_UI_DEFAULT_POLL_MS = 500;
export const WAIT_FOR_UI_MIN_POLL_MS = 100;

const COMMAND = 'wait for ui';

function hasSelector(query: UiQuery): boolean {
  return [query.text, query.resourceId, query.className, query.contentDescription].some(
    (value) => typeof value === 'string' && value.trim().length > 0
  );
}

function clamp(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.trunc(value), min), max);
}

/**
 * Polls fresh UIAutomator hierarchies until the selected element is visible or gone.
 * Unreadable or empty hierarchies (for example while the screen is animating) are
 * retried and never count as "gone".
 */
export async function waitForUi(
  input: WaitForUiInput,
  dependencies: WaitForUiDependencies
): Promise<Success<WaitForUiResult> | Failure> {
  const query: UiQuery = {
    text: input.text,
    resourceId: input.resourceId,
    className: input.className,
    contentDescription: input.contentDescription
  };
  if (!hasSelector(query)) {
    return fail('COMMAND_FAILED', COMMAND, null, '', 'Provide at least one of text, resourceId, className, or contentDescription.');
  }

  const state = input.state ?? 'visible';
  const timeoutMs = clamp(input.timeoutMs, WAIT_FOR_UI_DEFAULT_TIMEOUT_MS, 1, WAIT_FOR_UI_MAX_TIMEOUT_MS);
  const pollIntervalMs = clamp(input.pollIntervalMs, WAIT_FOR_UI_DEFAULT_POLL_MS, WAIT_FOR_UI_MIN_POLL_MS, timeoutMs);
  const startedAt = dependencies.now();
  const deadline = startedAt + timeoutMs;
  let attempts = 0;
  let lastObservation = 'No hierarchy was read.';

  for (;;) {
    attempts += 1;
    const read = await dependencies.readHierarchy();
    if (read.ok) {
      try {
        const nodes = parseUiHierarchy(read.xml);
        const element = findUiElement(nodes, query);
        if (state === 'visible' && element) {
          return ok({
            state,
            attempts,
            elapsedMs: dependencies.now() - startedAt,
            element,
            center: centerOf(element.bounds),
            xml: read.xml
          });
        }
        if (state === 'gone' && !element && nodes.length > 0) {
          return ok({ state, attempts, elapsedMs: dependencies.now() - startedAt, element: null, center: null, xml: read.xml });
        }
        lastObservation =
          nodes.length === 0
            ? 'The hierarchy contained no nodes.'
            : state === 'visible'
              ? 'The element was not on screen yet.'
              : 'The element was still on screen.';
      } catch (error) {
        lastObservation = error instanceof Error ? error.message : String(error);
      }
    } else {
      lastObservation = read.stderrTail.trim() || read.classification;
    }

    const remaining = deadline - dependencies.now();
    if (remaining <= 0) {
      return fail(
        'COMMAND_TIMEOUT',
        COMMAND,
        null,
        '',
        `Timed out after ${timeoutMs}ms waiting for the element to be ${state} (${attempts} checks). Last observation: ${lastObservation}`,
        [
          'Capture a fresh screenshot and dump_ui_hierarchy to see the current screen.',
          'Check the selector, or raise timeoutMs if the screen legitimately takes longer.'
        ]
      );
    }
    await dependencies.sleep(Math.min(pollIntervalMs, remaining));
  }
}
