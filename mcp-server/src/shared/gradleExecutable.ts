import { posix, win32 } from 'node:path';

export interface GradleExecutableDependencies {
  env: NodeJS.ProcessEnv;
  pathExists(path: string): boolean;
  platform?: NodeJS.Platform;
}

export function resolveGradleExecutable(dependencies: GradleExecutableDependencies): string {
  const platform = dependencies.platform ?? process.platform;
  const pathApi = platform === 'win32' ? win32 : posix;
  const executableNames = platform === 'win32' ? ['gradle.bat', 'gradle.cmd', 'gradle.exe'] : ['gradle'];
  const pathDelimiter = platform === 'win32' ? ';' : ':';
  const inheritedPath = platform === 'win32'
    ? Object.entries(dependencies.env).find(([key]) => key.toLowerCase() === 'path')?.[1]
    : dependencies.env.PATH;
  const inheritedGradle = (inheritedPath ?? '')
    .split(pathDelimiter)
    .filter(Boolean)
    .flatMap((directory) => executableNames.map((name) => pathApi.join(directory, name)))
    .find((candidate) => dependencies.pathExists(candidate));

  if (inheritedGradle) {
    return platform === 'win32' ? inheritedGradle : 'gradle';
  }

  if (platform === 'win32') {
    return 'gradle';
  }

  return [
    posix.join('/opt/homebrew/bin', 'gradle'),
    posix.join('/usr/local/bin', 'gradle')
  ].find((candidate) => dependencies.pathExists(candidate)) ?? 'gradle';
}
