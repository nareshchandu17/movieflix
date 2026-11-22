import mongoose from "mongoose";

const DownloadPreferenceSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true, index: true },
    quality: { type: String, default: "Auto" }, // Auto | Ultra HD 4K | HD 1080p | HD 720p | SD 480p
    wifiOnly: { type: Boolean, default: true },
    autoDeleteWatched: { type: Boolean, default: true },
    smartDownloads: { type: Boolean, default: false },
    smartCleanup: { type: Boolean, default: true },
    travelModeAutoDetect: { type: Boolean, default: false },
    downloadRecommendations: { type: Boolean, default: false },
    mobileDataQualityCap: { type: Boolean, default: false },
    maxConcurrent: { type: Number, default: 0 }, // 0 = use server default
  },
  { timestamps: true }
);

if (process.env.NODE_ENV === "development" && mongoose.models.DownloadPreference) {
  delete mongoose.models.DownloadPreference;
}

export default mongoose.models.DownloadPreference ||
  mongoose.model("DownloadPreference", DownloadPreferenceSchema);
