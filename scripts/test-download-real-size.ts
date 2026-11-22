/**
 * Real-tier generated download: SD 480p (~600-900MB), no size override.
 * Run: npx tsx --env-file=.env.local scripts/test-download-real-size.ts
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
    contentId: "555555",
    title: "Real Size Test",
    quality: "SD 480p",
  });
  const id = (download._id || download.id).toString();
  console.log("created", id);

  const deadline = Date.now() + 300_000;
  let doc: any = null;
  let last = "";
  while (Date.now() < deadline) {
    doc = await Download.findById(id).lean();
    const line = `${doc?.status} ${(doc?.progress || 0).toFixed(1)}% ${doc?.downloadedBytes}/${doc?.expectedBytes} speed=${doc?.speedBps}`;
    if (line !== last) { console.log(" ", line); last = line; }
    if (["COMPLETED", "FAILED", "CANCELLED", "SOURCE_UNAVAILABLE"].includes(doc?.status)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }

  if (doc?.status === "COMPLETED" && doc.storagePath) {
    const abs = await storage.resolveStoragePath(doc.storagePath);
    const stat = abs ? fs.statSync(abs) : null;
    console.log("FINAL: size", stat?.size, "expected", doc.expectedBytes,
      "match:", stat?.size === doc.expectedBytes ? "OK" : "MISMATCH");
    const gb = (stat?.size || 0) / 1073741824;
    console.log("size in GB:", gb.toFixed(2));
  } else {
    console.log("FINAL status:", doc?.status, doc?.errorMessage);
  }

  await engine.deleteDownload(userId, id);
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error("TEST FAILED:", e);
  process.exit(1);
});
