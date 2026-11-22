"use client";

/**
 * Client-side offline storage for completed downloads using OPFS
 * (Origin Private File System). Files synced here are genuinely playable
 * without network access in supporting browsers (Chromium, Edge, Firefox 111+).
 *
 * Ownership model: the server remains the source of truth for download jobs;
 * OPFS is a per-device cache of COMPLETED files only.
 */

const DB_NAME = "moviefix-offline";
const STORE = "downloads";
const META_PREFIX = "mf-opfs:";

export interface OfflineRecord {
  downloadId: string;
  opfsName: string;
  sizeBytes: number;
  syncedAt: string;
}

function opfsName(downloadId: string): string {
  return `mf-download-${downloadId}.mp4`;
}

export function supportsOPFS(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "storage" in navigator &&
    typeof (navigator.storage as any).getDirectory === "function"
  );
}

async function getRoot(): Promise<FileSystemDirectoryHandle | null> {
  if (!supportsOPFS()) return null;
  return (navigator.storage as any).getDirectory();
}

// --- metadata in IndexedDB ---------------------------------------------------

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE, { keyPath: "downloadId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getOfflineRecord(downloadId: string): Promise<OfflineRecord | null> {
  try {
    const db = await openDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(downloadId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function putOfflineRecord(rec: OfflineRecord): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

export async function removeOfflineRecord(downloadId: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(downloadId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

// --- OPFS file operations ----------------------------------------------------

async function getOPFSFile(downloadId: string): Promise<File | null> {
  const root = await getRoot();
  if (!root) return null;
  try {
    const handle = await root.getFileHandle(opfsName(downloadId));
    return await handle.getFile();
  } catch {
    return null;
  }
}

/**
 * If this download has been synced to OPFS, returns an object URL for local
 * playback. Caller must revoke the URL when done.
 */
export async function getOfflineObjectUrl(downloadId: string): Promise<string | null> {
  const rec = await getOfflineRecord(downloadId);
  if (!rec) return null;
  const file = await getOPFSFile(downloadId);
  if (!file || file.size !== rec.sizeBytes) {
    // Stale/corrupt local copy — drop the record
    await removeOfflineRecord(downloadId);
    return null;
  }
  return URL.createObjectURL(file);
}

/**
 * Stream the server file into OPFS in the background.
 * Real bytes end-to-end; resumable on next attempt if interrupted (we restart
 * the sync — acceptable for a cache tier).
 */
export async function syncDownloadToOPFS(
  downloadId: string,
  fileUrl: string,
  expectedSize: number
): Promise<boolean> {
  const root = await getRoot();
  if (!root) return false;

  try {
    const res = await fetch(fileUrl, { credentials: "same-origin" });
    if (!res.ok || !res.body) return false;

    const handle = await root.getFileHandle(opfsName(downloadId), { create: true });
    const writable = await handle.createWritable();

    const reader = res.body.getReader();
    let written = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          await writable.write(value);
          written += value.length;
        }
      }
      await writable.close();
    } catch (err) {
      await writable.abort().catch(() => {});
      throw err;
    }

    // Verify size matches what the server reported
    const file = await handle.getFile();
    if (expectedSize > 0 && file.size !== expectedSize) {
      await root.removeEntry(opfsName(downloadId)).catch(() => {});
      return false;
    }

    await putOfflineRecord({
      downloadId,
      opfsName: opfsName(downloadId),
      sizeBytes: file.size,
      syncedAt: new Date().toISOString(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function deleteOfflineCopy(downloadId: string): Promise<void> {
  const root = await getRoot();
  if (root) {
    await root.removeEntry(opfsName(downloadId)).catch(() => {});
  }
  await removeOfflineRecord(downloadId);
}

export async function isSyncedOffline(downloadId: string): Promise<boolean> {
  return (await getOfflineObjectUrl(downloadId)) !== null;
}
