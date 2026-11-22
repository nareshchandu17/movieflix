import { connectDB } from "../lib/db";
import Download from "../features/downloads/models/Download";

async function main() {
  await connectDB();
  const docs = await Download.find({}).sort({ createdAt: -1 }).limit(8).lean();
  console.log(
    JSON.stringify(
      docs.map((d: any) => ({
        id: d._id,
        status: d.status,
        bytes: d.downloadedBytes,
        exp: d.expectedBytes,
        err: d.errorMessage,
        retry: d.retryCount,
        path: d.tempPath || d.storagePath,
      })),
      null,
      1
    )
  );
  process.exit(0);
}
main();
