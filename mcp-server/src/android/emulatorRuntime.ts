import { createServer, type Server, type Socket } from 'node:net';
import { fail, ok, type Failure, type Success } from '../shared/result.js';

export interface EmulatorConsoleReporter {
  reportArgument: string;
  reportedDevice: Promise<Success<{ consolePort: number; deviceId: string }> | Failure>;
  close(): Promise<void>;
}

const MAX_CONSOLE_REPORT_BYTES = 32;
const MIN_EMULATOR_CONSOLE_PORT = 5_554;
const MAX_EMULATOR_CONSOLE_PORT = 5_682;

function consoleReportFailure(detail: string): Failure {
  return fail('EMULATOR_BOOT_FAILED', 'receive emulator console port', null, '', detail);
}

function closeServer(server: Server): Promise<void> {
  if (!server.listening) {
    return Promise.resolve();
  }

  return new Promise((resolveClose) => server.close(() => resolveClose()));
}

export async function openConsolePortReporter(
  timeoutMs: number
): Promise<Success<{ reporter: EmulatorConsoleReporter }> | Failure> {
  const sockets = new Set<Socket>();
  let settleReport: (result: Success<{ consolePort: number; deviceId: string }> | Failure) => void = () => undefined;
  let reportSettled = false;
  let timer: NodeJS.Timeout | undefined;
  const reportedDevice = new Promise<Success<{ consolePort: number; deviceId: string }> | Failure>((resolveReport) => {
    settleReport = resolveReport;
  });

  const server = createServer((socket) => {
    sockets.add(socket);
    void closeServer(server);
    let contents = '';

    socket.setEncoding('ascii');
    socket.on('data', (chunk: string) => {
      contents += chunk;
      if (Buffer.byteLength(contents, 'ascii') > MAX_CONSOLE_REPORT_BYTES) {
        finish(consoleReportFailure('The emulator console-port report exceeded the bounded protocol size.'));
        socket.destroy();
        return;
      }

    });
    socket.once('error', (error) => finish(consoleReportFailure(`Console-port reporting failed: ${error.message}`)));
    socket.once('close', () => {
      sockets.delete(socket);
      if (reportSettled) {
        return;
      }

      const value = contents.trim();
      const consolePort = /^\d+$/.test(value) ? Number(value) : Number.NaN;
      if (
        !Number.isSafeInteger(consolePort) ||
        consolePort < MIN_EMULATOR_CONSOLE_PORT ||
        consolePort > MAX_EMULATOR_CONSOLE_PORT ||
        consolePort % 2 !== 0
      ) {
        finish(consoleReportFailure(`The emulator returned a malformed console-port report: ${JSON.stringify(value)}.`));
        return;
      }

      finish(ok({ consolePort, deviceId: `emulator-${consolePort}` }));
    });
  });

  const finish = (result: Success<{ consolePort: number; deviceId: string }> | Failure): void => {
    if (reportSettled) {
      return;
    }
    reportSettled = true;
    if (timer) {
      clearTimeout(timer);
    }
    settleReport(result);
  };

  const listening = await new Promise<Success<{ port: number }> | Failure>((resolveListen) => {
    const onError = (error: Error): void => {
      server.off('listening', onListening);
      resolveListen(consoleReportFailure(`Unable to open a loopback console-port reporter: ${error.message}`));
    };
    const onListening = (): void => {
      server.off('error', onError);
      const address = server.address();
      if (!address || typeof address === 'string') {
        resolveListen(consoleReportFailure('The loopback console-port reporter did not expose a TCP port.'));
        return;
      }
      resolveListen(ok({ port: address.port }));
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(0, '127.0.0.1');
  });

  if (!listening.ok) {
    for (const socket of sockets) socket.destroy();
    await closeServer(server);
    return listening;
  }
  server.on('error', (error) => finish(consoleReportFailure(`Console-port reporter failed: ${error.message}`)));

  const boundedTimeoutMs = Math.max(1, Math.floor(timeoutMs));
  timer = setTimeout(
    () => finish(consoleReportFailure(`Timed out after ${boundedTimeoutMs} ms waiting for the emulator console port.`)),
    boundedTimeoutMs
  );
  const maxSeconds = Math.max(1, Math.ceil(boundedTimeoutMs / 1_000));

  return ok({
    reporter: {
      reportArgument: `tcp:${listening.port},max=${maxSeconds}`,
      reportedDevice,
      close: async () => {
        finish(consoleReportFailure('The console-port reporter closed before receiving a valid report.'));
        for (const socket of sockets) socket.destroy();
        await closeServer(server);
      }
    }
  });
}
