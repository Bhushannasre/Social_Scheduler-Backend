import cron from "node-cron";
import { Post } from "../models/Post.js";
import { Account } from "../models/Account.js";
import { ActivityLog } from "../models/ActivityLog.js";
import zernio from "./zernioService.js";

let isRunning = false;

export const initScheduler = () => {
  cron.schedule("* * * * *", async () => {
    // Skip if the previous run is still going, to avoid double publishing
    if (isRunning) return;
    isRunning = true;

    try {
      const now = new Date();
      const postsToPublish = await Post.find({
        status: "scheduled",
        scheduledFor: { $lte: now },
      });

      if (postsToPublish.length > 0) {
        console.log(`Found ${postsToPublish.length} posts due at ${now.toISOString()}`);
      }

      for (const post of postsToPublish) {
        try {
          const accounts = await Account.find({
            user: post.user,
            platform: { $in: post.platforms },
            status: "connected",
            zernioAccountId: { $exists: true },
          });

          if (accounts.length === 0) {
            console.log(`No connected Zernio accounts for post ${post._id}`);
            post.status = "failed";
            post.error = "No connected account for the selected platforms";
            await post.save();
            continue;
          }

          // Platform-aware posts send each platform its own text
          const perPlatform: Map<string, string> | undefined = post.platformContent;
          const zernioPlatforms = accounts.map((acc) => {
            const custom = perPlatform?.get?.(acc.platform);
            return {
              platform: acc.platform as any,
              accountId: acc.zernioAccountId!,
              ...(custom ? { customContent: custom } : {}),
            };
          });

          const payload = {
            content: post.content,
            publishNow: true,
            ...(post.mediaUrl
              ? { mediaItems: [{ type: post.mediaType || "image", url: post.mediaUrl }] }
              : {}),
            platforms: zernioPlatforms,
          };

          console.log(`Publishing post ${post._id} with media: ${post.mediaUrl || "none"}`);
          const response = await zernio.posts.createPost({ body: payload as any });

          const publishedPost = (response.data as any)?.post || response.data;
          if (!publishedPost) {
            throw new Error("Zernio response did not contain a post object");
          }
          console.log(`Zernio post created: ${publishedPost._id || publishedPost.id}`);

          post.status = "published";
          post.publishedAt = new Date();
          post.zernioPostId = publishedPost._id || publishedPost.id;
          post.error = undefined;
          await post.save();

          await ActivityLog.create({
            user: post.user,
            actionType: "POST_PUBLISHED",
            description: `Published post to ${accounts.map((a) => a.platform).join(", ")}`,
            relatedPost: post._id,
          });
        } catch (error: any) {
          console.log(
            `Failed to publish post ${post._id}:`,
            error?.response?.data || error?.message
          );
          post.status = "failed";
          const detail = error?.response?.data?.message || error?.response?.data?.error || error?.message;
          post.error = typeof detail === "string" ? detail.slice(0, 500) : "Publishing failed";
          await post.save();
        }
      }
    } catch (error) {
      console.log("Error in scheduler:", error);
    } finally {
      isRunning = false;
    }
  });

  console.log("Scheduler service initialized");
};
