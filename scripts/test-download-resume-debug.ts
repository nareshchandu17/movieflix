/**
 * Debug: pause mid-download, resume, watch state every 2s for 40s. Does NOT delete.
 * Run: npx tsx --env-file=.env.local scripts/test-download-resume-debug.ts
 */
import mongoose from "mongoose";

const userId = new mongoose.Types.ObjectId().toString();

async function main() {
  const engine = await import("../lib/downloads/engine");
  const Download = (await import("../features/downloads/models/Download")).default;
  const { connectDB } = await import("../lib/db");
  await connectDB();

  const { download } = await engine.createDownload(userId, {
    contentType: "movie",
    contentId: "999998",
    title: "Resume Debug Movie",
  });
  const id = (download._id || download.id).toString();
  console.log("created", id);

  // wait for DOWNLOADING with bytes
  for (let i = 0; i < 150; i++) {
    const d: any = await Download.findById(id).lean();
    if (d?.status === "DOWNLOADING" && (d.downloadedBytes || 0) > 50000) break;
    await new Promise((r) => setTimeout(r, 200));
  }

  const p = await engine.controlDownload(userId, id, "pause");
  console.log("pause:", p.ok ? "OK" : p.error);
  await new Promise((r) => setTimeout(r, 1500));

  const r = await engine.controlDownload(userId, id, "resume");
  console.log("resume:", r.ok ? "OK" : r.error);

  // watch for 40s
  for (let i = 0; i < 20; i++) {
    await new Promise((res) => setTimeout(res, 2000));
    const d: any = await Download.findById(id).lean();
    console.log(
      `t=${(i + 1) * 2}s status=${d?.status} bytes=${d?.downloadedBytes}/${d?.expectedBytes} speed=${d?.speedBps} retry=${d?.retryCount} err=${d?.errorCode}:${(d?.errorMessage || "").slice(0, 80)}`
    );
    if (["COMPLETED", "FAILED", "CANCELLED", "SOURCE_UNAVAILABLE"].includes(d?.status)) break;
  }

  // cleanup
  await engine.deleteDownload(userId, id);
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error("TEST FAILED:", e);
  process.exit(1);
});
