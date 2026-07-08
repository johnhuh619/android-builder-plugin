export interface CrashSummary {
  process?: string;
  exception?: string;
  topFrame?: string;
  lines: string[];
}

export interface LogSummary {
  crashes: CrashSummary[];
  errorLineCount: number;
}

function isErrorLine(line: string): boolean {
  return /\sE\s+\S+:/.test(line) || /^E\/\S+\(\s*\d+\):/.test(line) || /\b(?:ERROR|FATAL EXCEPTION)\b/.test(line);
}

function androidRuntimeMessage(line: string): string | undefined {
  const threadtimeMatch = line.match(/\bAndroidRuntime:\s?(.*)$/);
  if (threadtimeMatch) {
    return threadtimeMatch[1];
  }

  const briefMatch = line.match(/^E\/AndroidRuntime\(\s*\d+\):\s?(.*)$/);
  return briefMatch?.[1];
}

function extractException(message: string): string | undefined {
  if (message.startsWith('FATAL EXCEPTION:') || message.startsWith('Process:')) {
    return undefined;
  }

  return message.match(/(?:[A-Za-z_$][\w$]*\.)+[A-Za-z_$][\w$]*(?:: .*)?/)?.[0];
}

function summarizeCrashBlock(lines: string[]): CrashSummary {
  const messages = lines.map((line) => androidRuntimeMessage(line) ?? line.trim());
  const process = messages
    .map((message) => message.match(/Process:\s*([^,\s]+)/)?.[1])
    .find((value): value is string => Boolean(value));
  const exception = messages.map(extractException).find((value): value is string => Boolean(value));
  const topFrame = messages
    .map((message) => message.trim())
    .find((message) => message.startsWith('at '));

  return {
    process,
    exception,
    topFrame,
    lines
  };
}

export function summarizeCrashLogs(output: string): LogSummary {
  const lines = output.split(/\r?\n/).filter((line) => line.length > 0);
  const crashes: CrashSummary[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index].includes('FATAL EXCEPTION')) {
      continue;
    }

    const block: string[] = [];
    for (let blockIndex = index; blockIndex < lines.length; blockIndex += 1) {
      if (!androidRuntimeMessage(lines[blockIndex])) {
        break;
      }

      block.push(lines[blockIndex]);
    }

    crashes.push(summarizeCrashBlock(block));
    index += Math.max(block.length - 1, 0);
  }

  return {
    crashes,
    errorLineCount: lines.filter(isErrorLine).length
  };
}
