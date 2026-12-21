import mongoose from "mongoose";

const postSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    content: { type: String, required: true },
    mediaUrl: { type: String },
    mediaType: { type: String, enum: ["image", "video"] },
    platforms: [
      {
        type: String,
        enum: [
          "facebook",
          "twitter",
          "instagram",
          "linkedin",
          "facebook_page",
          "linkedin_page",
          "instagram_business",
        ],
        required: true,
      },
    ],
    // Optional per-platform text (platform-aware posts); falls back to `content`
    platformContent: { type: Map, of: String, default: undefined },
    scheduledFor: { type: Date, required: true },
    publishedAt: { type: Date },
    zernioPostId: { type: String },
    error: { type: String },
    status: {
      type: String,
      enum: ["draft", "scheduled", "published", "failed"],
      default: "scheduled",
    },
  },
  { timestamps: true }
);

export const Post = mongoose.models.Post || mongoose.model("Post", postSchema);