import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
// Works both from server/src (tsx) and server/dist (node)
export const ROOT_DIR = path.resolve(currentDir, '..', '..');

export const HOST = process.env.HOST || '0.0.0.0';
export const PORT = Number(process.env.PORT || 4080);

export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const DB_PATH = process.env.RIG_DB_PATH
  ? path.resolve(process.env.RIG_DB_PATH)
  : path.join(DATA_DIR, 'rig.sqlite');

export const STORAGE_DIR = process.env.RIG_STORAGE_DIR
  ? path.resolve(process.env.RIG_STORAGE_DIR)
  : path.join(ROOT_DIR, 'storage');

export const CLIENT_DIST_DIR = path.join(ROOT_DIR, 'client', 'dist');

export const STORAGE_SUBDIRS = ['uploads', 'clips', 'exports', 'assets'] as const;
export type StorageSubdir = (typeof STORAGE_SUBDIRS)[number];

export const MAX_UPLOAD_MB = Number(process.env.RIG_MAX_UPLOAD_MB || 4096);
export const MAX_UPLOAD_BYTES = Math.max(1, MAX_UPLOAD_MB) * 1024 * 1024;

export function ensureStorageDirs(storageDir: string, dbPath?: string): void {
  fs.mkdirSync(storageDir, { recursive: true });
  for (const subdir of STORAGE_SUBDIRS) {
    fs.mkdirSync(path.join(storageDir, subdir), { recursive: true });
  }
  if (dbPath && dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
}

export function resolveSafeStoragePath(storageDir: string, relativePath: string): string | null {
  const baseDir = path.resolve(storageDir);
  const normalizedRelative = relativePath.replace(/^\/+/, '');
  const resolved = path.resolve(baseDir, normalizedRelative);
  if (resolved === baseDir || !resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}
