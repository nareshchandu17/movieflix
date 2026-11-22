/**
 * Generated-source verification. Set DOWNLOAD_SYNTHETIC_SIZE_BYTES to a small
 * value (e.g. 5242880 = 5MB) so the test runs fast.
 * Run: npx tsx --env-file=.env.local scripts/test-download-generated.ts
 */
import mongoose from "mongoose";

const userId = new mongoose.Types.ObjectId().toString();

async function main() {
  const engine = await import("../lib/downloads/engine");
  const { syntheticSizeFor } = await import("../lib/downloads/config");
  const Download = (await import("../features/downloads/models/Download")).default;
  const { connectDB } = await import("../lib/db");
  const fs = await import("fs");
  const storage = await import("../lib/downloads/storage");
  await connectDB();

  // size determinism + quality scaling (uses real tiers when override=0)
  const a1 = syntheticSizeFor("movie:1", "HD 1080p");
  const a2 = syntheticSizeFor("movie:1", "HD 1080p");
  const b = syntheticSizeFor("movie:2", "HD 1080p");
  const sd = syntheticSizeFor("movie:1", "SD 480p");
  const uhd = syntheticSizeFor("movie:1", "Ultra HD 4K");
  console.log("deterministic:", a1 === a2 ? "OK" : "FAIL");
  console.log("varies by title:", a1 !== b ? "OK" : "note: same size (possible)");
  console.log("quality scaling 480p/1080p/4K:",
    `${(sd / 1048576).toFixed(0)}MB / ${(a1 / 1073741824).toFixed(2)}GB / ${(uhd / 1073741824).toFixed(2)}GB`);

  const { download } = await engine.createDownload(userId, {
    contentType: "movie",
    contentId: "777777",
    title: "Generated Size Test",
    quality: "HD 1080p",
  });
  const id = (download._id || download.id).toString();

  const deadline = Date.now() + 120_000;
  let doc: any = null;
  while (Date.now() < deadline) {
    doc = await Download.findById(id).lean();
    if (["COMPLETED", "FAILED", "CANCELLED", "SOURCE_UNAVAILABLE"].includes(doc?.status)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log("final:", doc?.status, "bytes:", doc?.downloadedBytes, "expected:", doc?.expectedBytes);

  if (doc?.status === "COMPLETED" && doc.storagePath) {
    const abs = await storage.resolveStoragePath(doc.storagePath);
    const stat = abs ? fs.statSync(abs) : null;
    console.log("file size:", stat?.size, "match:", stat?.size === doc.expectedBytes ? "OK" : "MISMATCH");
    if (abs && stat) {
      const fd = fs.openSync(abs, "r");
      const head = Buffer.alloc(32);
      fs.readSync(fd, head, 0, 32, 0);
      fs.closeSync(fd);
      console.log("header:", JSON.stringify(head.toString("latin1").slice(4, 12)), "(expect ftyp/isom)");
      // verify byte at prefix boundary wraps correctly: byte at offset 2433263 should equal byte 0 of prefix
      const b1 = Buffer.alloc(1); const b2 = Buffer.alloc(1);
      const fd2 = fs.openSync(abs, "r");
      fs.readSync(fd2, b1, 0, 1, 2433263);
      fs.readSync(fd2, b2, 0, 1, 0);
      fs.closeSync(fd2);
      console.log("cyclic wrap check:", b1.equals(b2) ? "OK" : "FAIL");
    }
  }

  await engine.deleteDownload(userId, id);
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error("TEST FAILED:", e);
  process.exit(1);
});
