import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { URL } from 'node:url';
import { adb, resolveAdbExecutable } from '../android/adb.js';
import { mapBrowserPointToDevice, parseWmSize, type BrowserPoint } from '../android/display.js';
import { captureScreencapPng } from '../android/screencap.js';
import { fail, ok, type Failure } from '../shared/result.js';

export interface StartBrowserMirrorInput {
  sessionId: string;
  deviceId: string;
  host?: string;
  port?: number;
  frameIntervalMs?: number;
}

export interface BrowserMirrorSessionInfo {
  sessionId: string;
  deviceId: string;
  host: string;
  port: number;
  url: string;
  frameIntervalMs: number;
  startedAt: string;
}

interface BrowserMirrorSession extends BrowserMirrorSessionInfo {
  state: 'running';
  requestedPort: number;
  sockets: Set<Socket>;
  server: Server;
}

interface StartingBrowserMirrorSession {
  sessionId: string;
  deviceId: string;
  host: string;
  requestedPort: number;
  frameIntervalMs: number;
  startedAt: string;
  state: 'starting';
  sockets: Set<Socket>;
  server: Server;
  settleStart: (result: StartBrowserMirrorResult) => void;
}

type ManagedBrowserMirrorSession = BrowserMirrorSession | StartingBrowserMirrorSession;

const sessions = new Map<string, ManagedBrowserMirrorSession>();

function buildStartInterruptedFailure(sessionId: string): Failure {
  return fail(
    'COMMAND_FAILED',
    'start browser mirror',
    null,
    '',
    `Mirror session ${sessionId} was stopped before startup completed.`
  );
}

export function buildMirrorHtml(input: { sessionId: string; frameIntervalMs: number }): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Android Mirror ${input.sessionId}</title>
  <style>
    html, body { margin: 0; height: 100%; background: #111; color: #eee; font-family: system-ui, sans-serif; }
    main { display: grid; grid-template-rows: auto 1fr; height: 100%; }
    header { padding: 8px 12px; background: #1f1f1f; font-size: 13px; }
    img { display: block; max-width: 100vw; max-height: calc(100vh - 38px); margin: auto; object-fit: contain; cursor: crosshair; }
  </style>
</head>
<body>
  <main>
    <header>Android mirror: ${input.sessionId}</header>
    <img id="screen" alt="Android device screen">
  </main>
  <script>
    const img = document.getElementById('screen');
    function refresh() {
      img.src = '/frame.png?ts=' + Date.now();
    }
    img.addEventListener('click', async (event) => {
      const rect = img.getBoundingClientRect();
      await fetch('/tap', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          clientX: event.clientX,
          clientY: event.clientY,
          elementLeft: rect.left,
          elementTop: rect.top,
          elementWidth: rect.width,
          elementHeight: rect.height
        })
      });
      refresh();
    });
    refresh();
    setInterval(refresh, ${input.frameIntervalMs});
  </script>
</body>
</html>`;
}

function sendJson(response: ServerResponse, statusCode: number, payload: unknown): void {
  response.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload, null, 2));
}

async function readRequestJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function getDeviceDisplaySize(deviceId: string): Promise<{ width: number; height: number }> {
  const result = await adb(['-s', deviceId, 'shell', 'wm', 'size'], { timeoutMs: 15_000 });
  if (!result.ok) {
    throw new Error(result.stderrTail || result.stdoutTail || 'Unable to read device display size.');
  }

  return parseWmSize(result.stdout);
}

function readFiniteNumber(value: unknown, fieldName: keyof Omit<BrowserPoint, 'deviceWidth' | 'deviceHeight'>): number | Failure {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fail('COMMAND_FAILED', 'browser mirror tap', null, '', `Malformed tap payload: ${fieldName} must be a finite number.`);
  }

  return value;
}

function parseTapBody(body: unknown): Omit<BrowserPoint, 'deviceWidth' | 'deviceHeight'> | Failure {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return fail('COMMAND_FAILED', 'browser mirror tap', null, '', 'Malformed tap payload: expected a JSON object.');
  }

  const point: Partial<Omit<BrowserPoint, 'deviceWidth' | 'deviceHeight'>> = {};
  for (const fieldName of [
    'clientX',
    'clientY',
    'elementLeft',
    'elementTop',
    'elementWidth',
    'elementHeight'
  ] as const) {
    const parsed = readFiniteNumber((body as Record<string, unknown>)[fieldName], fieldName);
    if (typeof parsed !== 'number') {
      return parsed;
    }

    point[fieldName] = parsed;
  }

  if ((point.elementWidth ?? 0) <= 0 || (point.elementHeight ?? 0) <= 0) {
    return fail('COMMAND_FAILED', 'browser mirror tap', null, '', 'Malformed tap payload: elementWidth and elementHeight must be greater than zero.');
  }

  return point as Omit<BrowserPoint, 'deviceWidth' | 'deviceHeight'>;
}

function isTapBody(parsedBody: Omit<BrowserPoint, 'deviceWidth' | 'deviceHeight'> | Failure): parsedBody is Omit<BrowserPoint, 'deviceWidth' | 'deviceHeight'> {
  return !('ok' in parsedBody);
}

async function handleTapRequest(deviceId: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
  let body: unknown;
  try {
    body = await readRequestJson(request);
  } catch {
    sendJson(response, 400, fail('COMMAND_FAILED', 'browser mirror tap', null, '', 'Malformed tap payload: invalid JSON body.'));
    return;
  }

  const parsedBody = parseTapBody(body);
  if (!isTapBody(parsedBody)) {
    sendJson(response, 400, parsedBody);
    return;
  }

  const display = await getDeviceDisplaySize(deviceId);
  const point = mapBrowserPointToDevice({ ...parsedBody, deviceWidth: display.width, deviceHeight: display.height });
  const tap = await adb(['-s', deviceId, 'shell', 'input', 'tap', String(point.x), String(point.y)], { timeoutMs: 15_000 });

  sendJson(response, tap.ok ? 200 : 500, tap.ok ? ok({ point }) : tap);
}

function isRunningSession(session: ManagedBrowserMirrorSession): session is BrowserMirrorSession {
  return session.state === 'running';
}

async function routeRequest(session: BrowserMirrorSession, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', session.url);

  if (request.method === 'GET' && url.pathname === '/') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(buildMirrorHtml({ sessionId: session.sessionId, frameIntervalMs: session.frameIntervalMs }));
    return;
  }

  if (request.method === 'GET' && url.pathname === '/frame.png') {
    const frame = await captureScreencapPng(resolveAdbExecutable(), session.deviceId);
    if (!frame.ok) {
      sendJson(response, 500, frame);
      return;
    }

    response.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    response.end(frame.bytes);
    return;
  }

  if (request.method === 'POST' && url.pathname === '/tap') {
    await handleTapRequest(session.deviceId, request, response);
    return;
  }

  sendJson(response, 404, fail('COMMAND_FAILED', 'browser mirror', null, '', `Unknown mirror route: ${url.pathname}`));
}

export type StartBrowserMirrorResult = (BrowserMirrorSessionInfo & { ok: true }) | Failure;

function trackSocket(sessionId: string, socket: Socket): void {
  const session = sessions.get(sessionId);
  if (!session) {
    socket.destroy();
    return;
  }

  session.sockets.add(socket);
  socket.once('close', () => {
    session.sockets.delete(socket);
  });
}

async function closeSession(session: ManagedBrowserMirrorSession): Promise<void> {
  sessions.delete(session.sessionId);
  if (session.state === 'starting') {
    session.settleStart(buildStartInterruptedFailure(session.sessionId));
  }

  session.server.closeIdleConnections?.();
  session.server.closeAllConnections?.();

  for (const socket of session.sockets) {
    socket.destroy();
  }

  await new Promise<void>((resolve) => {
    session.server.close(() => resolve());
  });
}

export async function startBrowserMirror(input: StartBrowserMirrorInput): Promise<StartBrowserMirrorResult> {
  if (sessions.has(input.sessionId)) {
    return fail('COMMAND_FAILED', 'start browser mirror', null, '', `Mirror session ${input.sessionId} already exists.`, [
      'Stop the existing browser mirror session before reusing the same sessionId.'
    ]);
  }

  const host = input.host ?? '127.0.0.1';
  const requestedPort = input.port ?? 0;
  const frameIntervalMs = Math.min(Math.max(input.frameIntervalMs ?? 750, 250), 5_000);
  const startedAt = new Date().toISOString();
  const sockets = new Set<Socket>();

  return await new Promise<StartBrowserMirrorResult>((resolve) => {
    let startSettled = false;
    const settleStart = (result: StartBrowserMirrorResult): void => {
      if (startSettled) {
        return;
      }

      startSettled = true;
      resolve(result);
    };

    const server = createServer((request, response) => {
      const session = sessions.get(input.sessionId);
      if (!session || !isRunningSession(session)) {
        sendJson(response, 410, fail('COMMAND_FAILED', 'browser mirror', null, '', 'Mirror session is closed.'));
        return;
      }

      routeRequest(session, request, response).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        sendJson(response, 500, fail('COMMAND_FAILED', 'browser mirror', null, '', message));
      });
    });
    server.on('connection', (socket) => {
      trackSocket(input.sessionId, socket);
    });

    const reservation: StartingBrowserMirrorSession = {
      sessionId: input.sessionId,
      deviceId: input.deviceId,
      host,
      requestedPort,
      frameIntervalMs,
      startedAt,
      state: 'starting',
      sockets,
      server,
      settleStart
    };
    sessions.set(input.sessionId, reservation);

    server.once('error', (error) => {
      if (sessions.get(input.sessionId) === reservation) {
        sessions.delete(input.sessionId);
      }

      settleStart(fail('COMMAND_FAILED', 'start browser mirror', null, '', error.message));
    });

    server.listen(requestedPort, host, () => {
      if (sessions.get(input.sessionId) !== reservation) {
        settleStart(buildStartInterruptedFailure(input.sessionId));
        return;
      }

      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : requestedPort;
      const url = `http://${host}:${port}/`;
      const session: BrowserMirrorSession = {
        state: 'running',
        sessionId: input.sessionId,
        deviceId: input.deviceId,
        host,
        requestedPort,
        port,
        url,
        frameIntervalMs,
        startedAt,
        sockets,
        server
      };
      sessions.set(input.sessionId, session);
      settleStart(
        ok({
          sessionId: session.sessionId,
          deviceId: session.deviceId,
          host: session.host,
          port: session.port,
          url: session.url,
          frameIntervalMs: session.frameIntervalMs,
          startedAt: session.startedAt
        })
      );
    });
  });
}

export function getBrowserMirrorStatus(sessionId: string): { ok: true; session: BrowserMirrorSessionInfo } | Failure {
  const session = sessions.get(sessionId);
  if (!session || !isRunningSession(session)) {
    return fail('COMMAND_FAILED', 'get browser mirror status', null, '', `Mirror session ${sessionId} does not exist.`);
  }

  const { server: _server, sockets: _sockets, state: _state, requestedPort: _requestedPort, ...info } = session;
  return ok({ session: info });
}

export async function stopBrowserMirror(sessionId: string): Promise<{ ok: true; sessionId: string; stopped: true } | Failure> {
  const session = sessions.get(sessionId);
  if (!session) {
    return fail('COMMAND_FAILED', 'stop browser mirror', null, '', `Mirror session ${sessionId} does not exist.`);
  }

  await closeSession(session);
  return ok({ sessionId, stopped: true });
}

export async function resetBrowserMirrorSessionsForTests(): Promise<void> {
  await Promise.all([...sessions.values()].map((session) => closeSession(session)));
}
