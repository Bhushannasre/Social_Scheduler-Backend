import { Response } from "express";
import { AuthRequest } from "../middlewares/authMiddlewware.js";
import { Post } from "../models/Post.js";
import { Generation } from "../models/Generation.js";
import zernio from "../services/zernioService.js";

const ymd = (d: Date) => d.toISOString().slice(0, 10);

type Engagement = {
  available: boolean;
  reason?: string;
  totals?: { impressions: number; reach: number; likes: number; comments: number; shares: number; clicks: number };
  topPosts?: Array<{
    id: string;
    content: string;
    platform?: string;
    url?: string;
    publishedAt?: string;
    likes: number;
    comments: number;
    shares: number;
    impressions: number;
    engagement: number;
  }>;
};

// Engagement numbers come from Zernio (needs its analytics add-on); never fails the whole request
const fetchEngagement = async (from: Date, to: Date, zernioIds: Set<string>): Promise<Engagement> => {
  if (zernioIds.size === 0) {
    return { available: false, reason: "No posts published through the app in this period yet." };
  }
  try {
    const res: any = await zernio.analytics.getAnalytics({
      query: {
        source: "late",
        fromDate: ymd(from),
        toDate: ymd(to),
        limit: 100,
        sortBy: "engagement",
        order: "desc",
        view: "summary",
      },
    });
    if (res?.error) {
      const e = res.error;
      const code = e?.code || e?.error;
      const reason =
        code === "analytics_addon_required"
          ? "Engagement metrics need Zernio's Analytics add-on on your Zernio plan."
          : e?.error || e?.message || "Zernio did not return analytics.";
      return { available: false, reason };
    }
    // Only this user's posts (Zernio's list is for the whole API key)
    const rows: any[] = (res?.data?.posts || []).filter((p: any) => p?.latePostId && zernioIds.has(String(p.latePostId)));
    const totals = { impressions: 0, reach: 0, likes: 0, comments: 0, shares: 0, clicks: 0 };
    const topPosts: NonNullable<Engagement["topPosts"]> = [];
    for (const p of rows) {
      const a = p.analytics || {};
      const n = (v: unknown) => (typeof v === "number" ? v : 0);
      totals.impressions += n(a.impressions);
      totals.reach += n(a.reach);
      totals.likes += n(a.likes);
      totals.comments += n(a.comments);
      totals.shares += n(a.shares);
      totals.clicks += n(a.clicks);
      topPosts.push({
        id: String(p._id || p.latePostId),
        content: p.content || "",
        platform: p.platform,
        url: p.platformPostUrl,
        publishedAt: p.publishedAt,
        likes: n(a.likes),
        comments: n(a.comments),
        shares: n(a.shares),
        impressions: n(a.impressions),
        engagement: n(a.likes) + n(a.comments) + n(a.shares) + n(a.saves),
      });
    }
    topPosts.sort((x, y) => y.engagement - x.engagement);
    return { available: true, totals, topPosts: topPosts.slice(0, 5) };
  } catch (error: any) {
    const status = error?.response?.status || error?.status;
    return {
      available: false,
      reason:
        status === 402 || status === 403
          ? "Engagement metrics need Zernio's Analytics add-on on your Zernio plan."
          : "Could not reach Zernio analytics right now.",
    };
  }
};

// GET /api/analytics?days=30
export const getAnalytics = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const to = new Date();
    const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);
    const user = req.user._id;

    const [posts, generations, upcoming] = await Promise.all([
      Post.find({
        user,
        status: { $in: ["published", "failed"] },
        // Published posts by when they went out, failed ones by when they were due
        $or: [
          { status: "published", publishedAt: { $gte: from } },
          { status: "published", publishedAt: null, updatedAt: { $gte: from } }, // posts from before publishedAt existed
          { status: "failed", scheduledFor: { $gte: from, $lte: to } },
        ],
      })
        .select("status platforms publishedAt updatedAt scheduledFor zernioPostId platformContent")
        .lean(),
      Generation.find({ user, createdAt: { $gte: from } }).select("tone platforms createdAt").lean(),
      Post.countDocuments({ user, status: "scheduled" }),
    ]);

    const published = posts.filter((p: any) => p.status === "published");
    const failed = posts.filter((p: any) => p.status === "failed");

    // Raw timestamps: the browser groups them by the user's local day / hour
    const events = posts.map((p: any) => ({
      at: (p.status === "failed" ? p.scheduledFor : p.publishedAt || p.updatedAt) as Date,
      status: p.status as "published" | "failed",
      platforms: p.platforms as string[],
      tailored: !!(p.platformContent && Object.keys(p.platformContent).length),
    }));

    const byPlatform: Record<string, number> = {};
    for (const p of published as any[]) for (const pl of p.platforms) byPlatform[pl] = (byPlatform[pl] || 0) + 1;

    const byTone: Record<string, number> = {};
    for (const g of generations as any[]) {
      const t = g.tone || "Other";
      byTone[t] = (byTone[t] || 0) + 1;
    }

    const zernioIds = new Set<string>(published.map((p: any) => p.zernioPostId).filter(Boolean));
    const engagement = await fetchEngagement(from, to, zernioIds);

    res.json({
      range: { days, from, to },
      totals: {
        published: published.length,
        failed: failed.length,
        upcoming,
        successRate: published.length + failed.length ? published.length / (published.length + failed.length) : null,
        generations: generations.length,
        platformAwareGenerations: (generations as any[]).filter((g) => g.platforms?.length).length,
      },
      events,
      byPlatform,
      byTone,
      engagement,
    });
  } catch (error: any) {
    res.status(500).json({ message: error?.message || "Server error" });
  }
};
