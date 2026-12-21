import { Response } from "express";
import mongoose from "mongoose";
import { GoogleGenAI } from "@google/genai";
import { AuthRequest } from "../middlewares/authMiddlewware.js";
import { cloudinary } from "../config/cloudinary.js";
import { generateImage, describeError } from "../services/imageService.js";
import { Generation } from "../models/Generation.js";
import { Post } from "../models/Post.js";
import { PLATFORM_RULES, supportedPlatform } from "../services/platformRules.js";

// Generate post
// POST /api/posts/generate
export const generatePost = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { prompt, tone, generateImage: wantImage } = req.body;
    // Optional: platforms to write a tailored version for (platform-aware mode)
    const platforms: string[] = Array.isArray(req.body.platforms)
      ? [...new Set<string>(req.body.platforms.filter((p: unknown) => typeof p === "string" && supportedPlatform(p)))]
      : [];

    if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
      res.status(400).json({ message: "Prompt is required" });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(400).json({ message: "Gemini API key is missing. Please add it to your server/.env file" });
      return;
    }

    const ai = new GoogleGenAI({ apiKey });

    let content = "";
    let imagePrompt: string = prompt;
    let variants: Record<string, string> | undefined;

    if (platforms.length > 0) {
      // Platform-aware: one tailored version per selected platform
      const rules = platforms.map((p) => `- "${p}" (${PLATFORM_RULES[p].label}): ${PLATFORM_RULES[p].guide}`).join("\n");
      const textResponse = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: `You are an expert social media copywriter.
Write the same message adapted for each platform below, about: "${prompt}".
Tone: ${tone || "Professional"}.
Follow each platform's rules strictly:
${rules}

Return JSON only, shaped exactly like:
{"variants": {${platforms.map((p) => `"${p}": "..."`).join(", ")}}, "imagePrompt": "..."}
"imagePrompt" is a highly descriptive prompt for an image generator that suits all versions (no text in the image).`,
        config: { responseMimeType: "application/json" },
      });

      const rawText = textResponse.text || "";
      try {
        const jsonMatch = rawText.match(/\{[\s\S]*\}/);
        const data = JSON.parse(jsonMatch ? jsonMatch[0] : rawText);
        variants = {};
        for (const p of platforms) {
          let text = typeof data?.variants?.[p] === "string" ? data.variants[p].trim() : "";
          // Hard limits are enforced, e.g. X's 280 characters
          const max = PLATFORM_RULES[p].maxChars;
          if (text.length > max) text = text.slice(0, max - 1).trimEnd() + "…";
          if (text) variants[p] = text;
        }
        imagePrompt = data?.imagePrompt || prompt;
      } catch {
        // fall through to the error below
      }
      if (!variants || Object.keys(variants).length === 0) {
        res.status(502).json({ message: "The AI did not return platform versions. Please try again." });
        return;
      }
      // `content` keeps the longest version as the general copy
      content = Object.values(variants).sort((x, y) => y.length - x.length)[0];
    } else {
      // Single general post
      const textResponse = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: `Generate a social media post based on this prompt: "${prompt}".
        Tone: ${tone || "Professional"}.
        Include relevant hashtags.
        Format the response as JSON with "content" and "imagePrompt" fields.
        The "imagePrompt" should be a highly descriptive prompt for an image generator
        that complements the post.`,
      });

      const rawText = textResponse.text || "";
      try {
        const jsonMatch = rawText.match(/\{[\s\S]*\}/);
        const data = jsonMatch ? JSON.parse(jsonMatch[0]) : { content: rawText, imagePrompt: prompt };
        content = data.content || rawText;
        imagePrompt = data.imagePrompt || prompt;
      } catch {
        content = rawText;
      }
    }

    // Generate image (optional) - Leonardo, then Gemini, then free Pollinations as fallbacks
    let mediaUrl = "";
    let imageError = "";
    let imageProvider = "";
    if (wantImage) {
      try {
        const result = await generateImage(imagePrompt || prompt);
        mediaUrl = result.url;
        imageProvider = result.provider;
      } catch (error: any) {
        // Text is still returned if every image provider fails
        imageError = error?.message || String(error);
        console.log("Image generation failed:", imageError);
      }
    }

    // Save generation to DB
    const generation = await Generation.create({
      user: req.user._id,
      prompt,
      content,
      mediaUrl,
      mediaType: mediaUrl ? "image" : undefined,
      tone,
      platforms: variants ? Object.keys(variants) : undefined,
      variants,
    });

    res.json({
      ...generation.toObject({ flattenMaps: true }),
      imageError: imageError || undefined,
      imageProvider: imageProvider || undefined,
    });
  } catch (error: any) {
    res.status(500).json({ message: describeError(error) || "Server error" });
  }
};

// Delete a generation
// DELETE /api/posts/generations/:id
export const deleteGeneration = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      res.status(400).json({ message: "Invalid id" });
      return;
    }
    const deleted = await Generation.findOneAndDelete({ _id: id, user: req.user._id });
    if (!deleted) {
      res.status(404).json({ message: "Generation not found" });
      return;
    }
    res.json({ message: "Generation removed" });
  } catch (error: any) {
    res.status(500).json({ message: error?.message || "Server error" });
  }
};

// Get generations
// GET /api/posts/generations
export const getGenerations = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const generations = await Generation.find({ user: req.user._id }).sort({ createdAt: -1 });
    res.json(generations);
  } catch (error: any) {
    res.status(500).json({ message: error?.message || "Server error" });
  }
};

// Get posts
// GET /api/posts
export const getPosts = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const posts = await Post.find({ user: req.user._id }).sort({ scheduledFor: 1 });
    res.json(posts);
  } catch (error: any) {
    res.status(500).json({ message: error?.message || "Server error" });
  }
};

// platformContent may arrive as an object (JSON body) or a string (FormData).
// Keeps only selected platforms, and enforces each platform's character limit.
const parsePlatformContent = (raw: unknown, platforms: string[]): Record<string, string> | undefined => {
  if (!raw) return undefined;
  let obj: unknown = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      throw new Error("platformContent is not valid JSON");
    }
  }
  if (typeof obj !== "object" || obj === null) return undefined;
  const out: Record<string, string> = {};
  for (const [platform, text] of Object.entries(obj as Record<string, unknown>)) {
    if (!platforms.includes(platform) || typeof text !== "string" || !text.trim()) continue;
    const max = PLATFORM_RULES[platform]?.maxChars;
    if (max && text.length > max) {
      throw new Error(`${PLATFORM_RULES[platform].label} text is ${text.length} characters (max ${max})`);
    }
    out[platform] = text.trim();
  }
  return Object.keys(out).length ? out : undefined;
};

// Schedule post
// POST /api/posts
export const schedulePosts = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { content, platforms, scheduledFor } = req.body;

    if (!content || !platforms || !scheduledFor) {
      res.status(400).json({ message: "content, platforms and scheduledFor are required" });
      return;
    }

    // platforms may arrive as a stringified array (FormData) or a comma-separated string
    let parsedPlatforms: string[] = platforms;
    if (typeof platforms === "string") {
      try {
        parsedPlatforms = JSON.parse(platforms);
      } catch {
        parsedPlatforms = platforms.split(",").map((p: string) => p.trim());
      }
    }

    if (isNaN(new Date(scheduledFor).getTime())) {
      res.status(400).json({ message: "scheduledFor is not a valid date" });
      return;
    }

    let platformContent: Record<string, string> | undefined;
    try {
      platformContent = parsePlatformContent(req.body.platformContent, parsedPlatforms);
    } catch (e: any) {
      res.status(400).json({ message: e.message });
      return;
    }

    let mediaUrl: string | undefined = req.body.mediaUrl;
    let mediaType: "image" | "video" | undefined = req.body.mediaType;

    if (req.file) {
      const result = await new Promise<any>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          { resource_type: "auto", folder: "social-scheduler" },
          (error, result) => {
            if (error) reject(error);
            else resolve(result);
          }
        );
        stream.end(req.file!.buffer);
      });
      mediaUrl = result.secure_url;
      mediaType = result.resource_type === "video" ? "video" : "image";
    }

    const post = await Post.create({
      user: req.user._id,
      content,
      platforms: parsedPlatforms,
      platformContent,
      mediaUrl,
      mediaType,
      scheduledFor,
      status: "scheduled",
    });

    res.status(201).json(post);
  } catch (error: any) {
    res.status(500).json({ message: error?.message || "Server error" });
  }
};

// Delete a scheduled / failed post
// DELETE /api/posts/:id
export const deletePost = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      res.status(400).json({ message: "Invalid post id" });
      return;
    }

    const post = await Post.findOne({ _id: id, user: req.user._id });
    if (!post) {
      res.status(404).json({ message: "Post not found" });
      return;
    }
    if (post.status === "published") {
      res.status(400).json({ message: "Published posts cannot be deleted here" });
      return;
    }

    await post.deleteOne();
    res.json({ message: "Post deleted" });
  } catch (error: any) {
    res.status(500).json({ message: error?.message || "Server error" });
  }
};

// Reschedule / edit a scheduled or failed post (used by the calendar drag & drop)
// PATCH /api/posts/:id
export const updatePost = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      res.status(400).json({ message: "Invalid post id" });
      return;
    }
    const post = await Post.findOne({ _id: id, user: req.user._id });
    if (!post) {
      res.status(404).json({ message: "Post not found" });
      return;
    }
    if (post.status === "published") {
      res.status(400).json({ message: "Published posts cannot be changed" });
      return;
    }

    const { scheduledFor, content } = req.body;
    if (scheduledFor !== undefined) {
      const when = new Date(scheduledFor);
      if (isNaN(when.getTime())) {
        res.status(400).json({ message: "scheduledFor is not a valid date" });
        return;
      }
      if (when.getTime() <= Date.now()) {
        res.status(400).json({ message: "Pick a time in the future" });
        return;
      }
      post.scheduledFor = when;
      // Moving a failed post to a new time queues it again
      if (post.status === "failed") {
        post.status = "scheduled";
        post.error = undefined;
      }
    }
    if (content !== undefined) {
      if (typeof content !== "string" || !content.trim()) {
        res.status(400).json({ message: "Content cannot be empty" });
        return;
      }
      post.content = content.trim();
    }
    if (req.body.platformContent !== undefined) {
      try {
        post.platformContent = parsePlatformContent(req.body.platformContent, post.platforms);
      } catch (e: any) {
        res.status(400).json({ message: e.message });
        return;
      }
    }

    await post.save();
    res.json(post);
  } catch (error: any) {
    res.status(500).json({ message: error?.message || "Server error" });
  }
};
