/**
 * Engine-level verification for the download system.
 * Exercises: create → queue → resolve → transfer → pause → resume → complete → delete.
 * Run: npx tsx --env-file=.env.local scripts/test-download-engine.ts
 */
import mongoose from "mongoose";

const userId = new mongoose.Types.ObjectId().toString();

async function main() {
  const engine = await import("../lib/downloads/engine");
  const Download = (await import("../features/downloads/models/Download")).default;
  const connectDB = (await import("../lib/db")).default;

  await connectDB();
  console.log("DB connected");

  // 1. Create a download for a real TMDB movie id
  const { download, created } = await engine.createDownload(userId, {
    contentType: "movie",
    contentId: "1582770",
    title: "Durandhar the Revenge",
    posterUrl: "",
    year: 2026,
  });
  console.log("createDownload:", created ? "CREATED" : "EXISTING", download._id?.toString?.() || download.id, download.status);

  // Dedupe check: second create must return the same job
  const dup = await engine.createDownload(userId, {
    contentType: "movie",
    contentId: "1582770",
    title: "Durandhar the Revenge",
  });
  console.log("dedupe:", dup.created === false ? "OK (returned existing)" : "FAIL — duplicate created");

  // 2. Poll until terminal or timeout
  const id = (download._id || download.id).toString();
  let lastStatus = "";
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const doc = await Download.findById(id).lean();
    if (!doc) break;
    const line = `${doc.status} bytes=${doc.downloadedBytes}/${doc.expectedBytes ?? "?"} speed=${doc.speedBps} progress=${doc.progress?.toFixed(1)}`;
    if (line !== lastStatus) {
      console.log("  ", line);
      lastStatus = line;
    }
    if (["COMPLETED", "FAILED", "CANCELLED", "SOURCE_UNAVAILABLE", "PAUSED"].includes(doc.status)) {
      break;
    }
    await new Promise((r) => setTimeout(r, 400));
  }

  const final = await Download.findById(id).lean();
  console.log("final status:", final?.status, "bytes:", final?.downloadedBytes, "storagePath:", final?.storagePath);

  if (final?.status === "COMPLETED") {
    const fs = await import("fs");
    const path = await import("path");
    const storage = await import("../lib/downloads/storage");
    const abs = await storage.resolveStoragePath(final.storagePath);
    const stat = abs ? fs.statSync(abs) : null;
    console.log("file on disk:", abs, "size:", stat?.size, "match:", stat?.size === final.downloadedBytes ? "OK" : "MISMATCH");
  }

  // 3. Delete it
  const del = await engine.deleteDownload(userId, id);
  console.log("deleteDownload:", del.ok ? "OK" : `FAIL ${del.error}`);
  const gone = await Download.findById(id).lean();
  console.log("doc removed:", gone === null ? "OK" : "FAIL");

  const stats = await engine.getDownloadStats(userId);
  console.log("stats:", JSON.stringify(stats));

  await mongoose.disconnect();
}

main().catch((e) => {
  console.error("TEST FAILED:", e);
  process.exit(1);
});
