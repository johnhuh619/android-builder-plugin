import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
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
  server: Server;
}

const sessions = new Map<string, BrowserMirrorSession>();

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

async function handleTapRequest(deviceId: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const body = (await readRequestJson(request)) as Omit<BrowserPoint, 'deviceWidth' | 'deviceHeight'>;
  const display = await getDeviceDisplaySize(deviceId);
  const point = mapBrowserPointToDevice({ ...body, deviceWidth: display.width, deviceHeight: display.height });
  const tap = await adb(['-s', deviceId, 'shell', 'input', 'tap', String(point.x), String(point.y)], { timeoutMs: 15_000 });

  sendJson(response, tap.ok ? 200 : 500, tap.ok ? ok({ point }) : tap);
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

export async function startBrowserMirror(input: StartBrowserMirrorInput): Promise<StartBrowserMirrorResult> {
  if (sessions.has(input.sessionId)) {
    return fail('COMMAND_FAILED', 'start browser mirror', null, '', `Mirror session ${input.sessionId} already exists.`, [
      'Stop the existing browser mirror session before reusing the same sessionId.'
    ]);
  }

  const host = input.host ?? '127.0.0.1';
  const requestedPort = input.port ?? 0;
  const frameIntervalMs = Math.min(Math.max(input.frameIntervalMs ?? 750, 250), 5_000);

  return await new Promise<StartBrowserMirrorResult>((resolve) => {
    const server = createServer((request, response) => {
      const session = sessions.get(input.sessionId);
      if (!session) {
        sendJson(response, 410, fail('COMMAND_FAILED', 'browser mirror', null, '', 'Mirror session is closed.'));
        return;
      }

      routeRequest(session, request, response).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        sendJson(response, 500, fail('COMMAND_FAILED', 'browser mirror', null, '', message));
      });
    });

    server.once('error', (error) => {
      resolve(fail('COMMAND_FAILED', 'start browser mirror', null, '', error.message));
    });

    server.listen(requestedPort, host, () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : requestedPort;
      const url = `http://${host}:${port}/`;
      const session: BrowserMirrorSession = {
        sessionId: input.sessionId,
        deviceId: input.deviceId,
        host,
        port,
        url,
        frameIntervalMs,
        startedAt: new Date().toISOString(),
        server
      };
      sessions.set(input.sessionId, session);
      resolve(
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
  if (!session) {
    return fail('COMMAND_FAILED', 'get browser mirror status', null, '', `Mirror session ${sessionId} does not exist.`);
  }

  const { server: _server, ...info } = session;
  return ok({ session: info });
}

export async function stopBrowserMirror(sessionId: string): Promise<{ ok: true; sessionId: string; stopped: true } | Failure> {
  const session = sessions.get(sessionId);
  if (!session) {
    return fail('COMMAND_FAILED', 'stop browser mirror', null, '', `Mirror session ${sessionId} does not exist.`);
  }

  sessions.delete(sessionId);
  await new Promise<void>((resolve) => session.server.close(() => resolve()));
  return ok({ sessionId, stopped: true });
}

export async function resetBrowserMirrorSessionsForTests(): Promise<void> {
  await Promise.all([...sessions.keys()].map((sessionId) => stopBrowserMirror(sessionId)));
}
