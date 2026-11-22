/**
 * Cancel verification: start a throttled download, cancel mid-flight,
 * confirm CANCELLED status and temp file removal.
 * Run: npx tsx --env-file=.env.local scripts/test-download-cancel.ts
 */
import mongoose from "mongoose";

const userId = new mongoose.Types.ObjectId().toString();

async function main() {
  const engine = await import("../lib/downloads/engine");
  const Download = (await import("../features/downloads/models/Download")).default;
  const { connectDB } = await import("../lib/db");
  const fs = await import("fs");
  const storage = await import("../lib/downloads/storage");
  await connectDB();

  const { download } = await engine.createDownload(userId, {
    contentType: "movie",
    contentId: "999997",
    title: "Cancel Test Movie",
  });
  const id = (download._id || download.id).toString();

  for (let i = 0; i < 150; i++) {
    const d: any = await Download.findById(id).lean();
    if (d?.status === "DOWNLOADING" && (d.downloadedBytes || 0) > 50000) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  const mid: any = await Download.findById(id).lean();
  console.log("mid:", mid?.status, mid?.downloadedBytes);
  const tempAbs = mid?.tempPath ? await storage.resolveStoragePath(mid.tempPath) : null;
  console.log("temp exists before cancel:", tempAbs ? fs.existsSync(tempAbs) : "n/a");

  const c = await engine.controlDownload(userId, id, "cancel");
  console.log("cancel:", c.ok ? "OK" : c.error);
  await new Promise((r) => setTimeout(r, 1000));

  const after: any = await Download.findById(id).lean();
  console.log("after:", after?.status);
  const tempAbs2 = after?.tempPath ? await storage.resolveStoragePath(after.tempPath) : tempAbs;
  console.log("temp exists after cancel:", tempAbs2 ? fs.existsSync(tempAbs2) : "n/a");

  // ownership check: another user cannot control it
  const other = await engine.controlDownload(new mongoose.Types.ObjectId().toString(), id, "cancel");
  console.log("cross-user control blocked:", !other.ok ? "OK" : "FAIL");

  await engine.deleteDownload(userId, id);
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error("TEST FAILED:", e);
  process.exit(1);
});
