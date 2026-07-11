import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  writeFileSync
} from 'node:fs';

export interface ScaffoldFileIdentity {
  dev: bigint;
  ino: bigint;
}

interface CreatedScaffoldDirectory {
  path: string;
  identity: ScaffoldFileIdentity;
}

export const scaffoldFileSystem = {
  createStagingDirectory(prefix: string): CreatedScaffoldDirectory {
    const path = mkdtempSync(prefix);
    const stats = lstatSync(path, { bigint: true });
    return { path, identity: { dev: stats.dev, ino: stats.ino } };
  },

  createOwnedDirectory(path: string): ScaffoldFileIdentity {
    mkdirSync(path);
    const stats = lstatSync(path, { bigint: true });
    if (!stats.isDirectory() || stats.isSymbolicLink()) {
      throw Object.assign(new Error(`Created directory changed type before identity capture: ${path}`), {
        code: 'EEXIST'
      });
    }
    return { dev: stats.dev, ino: stats.ino };
  },

  openExistingFile(path: string): number {
    return openSync(path, constants.O_RDONLY);
  },

  openExclusiveFile(path: string, mode: number): number {
    return openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, mode);
  },

  captureDescriptorIdentity(descriptor: number): ScaffoldFileIdentity {
    const stats = fstatSync(descriptor, { bigint: true });
    return { dev: stats.dev, ino: stats.ino };
  },

  capturePathIdentity(path: string): ScaffoldFileIdentity {
    const stats = lstatSync(path, { bigint: true });
    return { dev: stats.dev, ino: stats.ino };
  },

  writeDescriptor(descriptor: number, contents: Buffer): void {
    writeFileSync(descriptor, contents);
  },

  preserveMode(descriptor: number, mode: number): void {
    if (process.platform !== 'win32') {
      fchmodSync(descriptor, mode);
    }
  },

  closeDescriptor(descriptor: number): void {
    closeSync(descriptor);
  }
};
