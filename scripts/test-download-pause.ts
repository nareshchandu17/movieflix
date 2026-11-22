/**
 * Pause/resume verification. Requires DOWNLOAD_RATE_LIMIT_BPS to be set low
 * (e.g. 300000) so the transfer is observable.
 * Run: npx tsx --env-file=.env.local scripts/test-download-pause.ts
 */
import mongoose from "mongoose";

const userId = new mongoose.Types.ObjectId().toString();

async function main() {
  const engine = await import("../lib/downloads/engine");
  const Download = (await import("../features/downloads/models/Download")).default;
  const connectDB = (await import("../lib/db")).default;

  await connectDB();

  const { download } = await engine.createDownload(userId, {
    contentType: "movie",
    contentId: "999999",
    title: "Pause Test Movie",
  });
  const id = (download._id || download.id).toString();
  console.log("created", id);

  // Wait until DOWNLOADING with some bytes
  let doc: any = null;
  for (let i = 0; i < 100; i++) {
    doc = await Download.findById(id).lean();
    if (doc?.status === "DOWNLOADING" && (doc.downloadedBytes || 0) > 10000) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  console.log("mid-download:", doc?.status, "bytes:", doc?.downloadedBytes);
  const bytesAtPause = doc?.downloadedBytes || 0;

  // PAUSE
  const p = await engine.controlDownload(userId, id, "pause");
  console.log("pause:", p.ok ? "OK" : p.error);
  await new Promise((r) => setTimeout(r, 800));
  doc = await Download.findById(id).lean();
  console.log("after pause:", doc?.status, "bytes:", doc?.downloadedBytes);
  const bytesAfterPause = doc?.downloadedBytes || 0;

  // wait 1.5s — bytes must NOT grow while paused
  await new Promise((r) => setTimeout(r, 1500));
  doc = await Download.findById(id).lean();
  const bytesWhilePaused = doc?.downloadedBytes || 0;
  console.log("paused stability:", bytesWhilePaused === bytesAfterPause ? "OK (no growth)" : `FAIL grew ${bytesAfterPause} -> ${bytesWhilePaused}`);

  // RESUME
  const r = await engine.controlDownload(userId, id, "resume");
  console.log("resume:", r.ok ? "OK" : r.error);

  // wait for completion
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    doc = await Download.findById(id).lean();
    if (["COMPLETED", "FAILED", "CANCELLED", "SOURCE_UNAVAILABLE"].includes(doc?.status)) break;
    await new Promise((res) => setTimeout(res, 400));
  }
  console.log("final:", doc?.status, "bytes:", doc?.downloadedBytes, "expected:", doc?.expectedBytes);
  console.log("pause preserved bytes:", bytesAtPause > 0 && doc?.downloadedBytes >= bytesAtPause ? "OK" : "CHECK");

  await engine.deleteDownload(userId, id);
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error("TEST FAILED:", e);
  process.exit(1);
});
