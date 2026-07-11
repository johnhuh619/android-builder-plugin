import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  writeFileSync
} from 'node:fs';

export interface ScaffoldFileIdentity {
  dev: bigint;
  ino: bigint;
}

export interface ScaffoldDescriptorMetadata extends ScaffoldFileIdentity {
  isFile: boolean;
  mode: bigint;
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
    const pathStats = lstatSync(path);
    if (pathStats.isSymbolicLink()) {
      throw Object.assign(new Error(`Refusing scaffold inspection open for symlink: ${path}`), {
        code: 'ELOOP'
      });
    }

    let flags = constants.O_RDONLY;
    if (typeof constants.O_NONBLOCK === 'number') {
      flags |= constants.O_NONBLOCK;
    }
    if (typeof constants.O_NOFOLLOW === 'number') {
      flags |= constants.O_NOFOLLOW;
    }
    return openSync(path, flags);
  },

  openExclusiveFile(path: string, mode: number): number {
    return openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, mode);
  },

  captureDescriptorIdentity(descriptor: number): ScaffoldFileIdentity {
    const stats = fstatSync(descriptor, { bigint: true });
    return { dev: stats.dev, ino: stats.ino };
  },

  inspectDescriptor(descriptor: number): ScaffoldDescriptorMetadata {
    const stats = fstatSync(descriptor, { bigint: true });
    return { dev: stats.dev, ino: stats.ino, isFile: stats.isFile(), mode: stats.mode };
  },

  capturePathIdentity(path: string): ScaffoldFileIdentity {
    const stats = lstatSync(path, { bigint: true });
    return { dev: stats.dev, ino: stats.ino };
  },

  writeDescriptor(descriptor: number, contents: Buffer): void {
    writeFileSync(descriptor, contents);
  },

  readDescriptor(descriptor: number): Buffer {
    return readFileSync(descriptor);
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
