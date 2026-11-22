import path from "path";
import fs from "fs/promises";
import { DOWNLOAD_STORAGE_ROOT } from "./config";

/** Resolve the absolute storage root, creating it if needed. */
export async function getStorageRoot(): Promise<string> {
  const root = path.isAbsolute(DOWNLOAD_STORAGE_ROOT)
    ? DOWNLOAD_STORAGE_ROOT
    : path.join(process.cwd(), DOWNLOAD_STORAGE_ROOT);
  await fs.mkdir(root, { recursive: true });
  return root;
}

/** Directory for a given user's downloads. */
export async function userDir(userId: string): Promise<string> {
  const root = await getStorageRoot();
  const dir = path.join(root, sanitizeId(userId));
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

/**
 * Turn a stored relative path into an absolute path, refusing traversal.
 * Stored paths are always relative like "<userId>/<downloadId>.mp4".
 */
export async function resolveStoragePath(relativePath: string): Promise<string | null> {
  if (!relativePath || relativePath.includes("..") || path.isAbsolute(relativePath)) {
    return null;
  }
  const root = await getStorageRoot();
  const abs = path.resolve(root, relativePath);
  if (!abs.startsWith(path.resolve(root))) return null;
  return abs;
}

export function sanitizeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "_");
}

/** Relative storage path for a download's in-progress temp file. */
export function tempRelPath(userId: string, downloadId: string): string {
  return `${sanitizeId(userId)}/${sanitizeId(downloadId)}.part`;
}

/** Relative storage path for a completed file. */
export function finalRelPath(userId: string, downloadId: string, fileName: string): string {
  const ext = path.extname(fileName);
  const base = fileName.slice(0, fileName.length - ext.length);
  const safeName = sanitizeId(base) + ext;
  return `${sanitizeId(userId)}/${sanitizeId(downloadId)}-${safeName}`;
}

/** Total bytes stored for a user (completed files only). */
export async function userStorageBytes(userId: string): Promise<number> {
  const dir = await userDir(userId);
  let total = 0;
  try {
    const entries = await fs.readdir(dir);
    for (const entry of entries) {
      if (entry.endsWith(".part")) continue;
      const stat = await fs.stat(path.join(dir, entry)).catch(() => null);
      if (stat?.isFile()) total += stat.size;
    }
  } catch {
    // directory may not exist yet
  }
  return total;
}

/** Remove temp file if present; returns bytes it occupied. */
export async function removeTempFile(relativePath: string): Promise<number> {
  const abs = await resolveStoragePath(relativePath);
  if (!abs) return 0;
  try {
    const stat = await fs.stat(abs);
    await fs.unlink(abs);
    return stat.size;
  } catch {
    return 0;
  }
}
