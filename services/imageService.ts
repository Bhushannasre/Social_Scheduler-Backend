import axios from "axios";
import { GoogleGenAI } from "@google/genai";
import { cloudinary } from "../config/cloudinary.js";

/**
 * AI image generation with fallbacks.
 * Order: Leonardo (if LEONARDO_API_KEY) -> Gemini image (if GEMINI_API_KEY) -> Pollinations (free, no key).
 * The first provider that returns an image wins; the others are only tried if it fails
 * (for example Leonardo's 402 "Insufficient tokens").
 */

type Provider = { name: string; run: (prompt: string) => Promise<string> };

// Turn axios / provider errors into one short readable line
export const describeError = (error: any): string => {
  const data = error?.response?.data;
  const status = error?.response?.status;
  if (Array.isArray(data) && data[0]?.message) {
    const code = data[0]?.extensions?.statusCode;
    return `${data[0].message}${code ? ` (${code})` : ""}`;
  }
  if (data?.error) return typeof data.error === "string" ? data.error : JSON.stringify(data.error);
  if (data?.message) return data.message;
  if (status) return `HTTP ${status}`;
  const message: string = error?.message || String(error);
  // The Gemini SDK puts the raw JSON error body in .message
  try {
    const parsed = JSON.parse(message.slice(message.indexOf("{")));
    if (parsed?.error?.message) return parsed.error.message;
  } catch {
    // not JSON
  }
  return message;
};

// Upload a remote URL or data URI to Cloudinary; fall back to the original URL (never to a data URI)
const persist = async (source: string): Promise<string> => {
  try {
    const result = await cloudinary.uploader.upload(source, { folder: "ai-generations" });
    return result.secure_url;
  } catch (error: any) {
    console.log("Cloudinary upload failed:", error?.message || error);
    if (source.startsWith("data:")) throw new Error("Cloudinary upload failed for generated image");
    return source;
  }
};

const pollLeonardoJob = async (generationId: string, apiKey: string): Promise<string> => {
  for (let i = 0; i < 36; i++) {
    let generation: any;
    try {
      const response = await axios.get(
        `https://cloud.leonardo.ai/api/rest/v1/generations/${generationId}`,
        { headers: { accept: "application/json", authorization: `Bearer ${apiKey}` } }
      );
      generation = response.data.generations_by_pk;
    } catch (error: any) {
      console.error("Leonardo polling error:", describeError(error));
    }
    if (generation?.status === "COMPLETE") {
      const url = generation.generated_images?.[0]?.url;
      if (!url) throw new Error("Generation complete but no image found");
      return url;
    }
    if (generation?.status === "FAILED") throw new Error("Leonardo generation failed");
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error("Leonardo generation timed out");
};

const leonardo = (apiKey: string): Provider => ({
  name: "Leonardo",
  run: async (prompt) => {
    const res = await axios.post(
      "https://cloud.leonardo.ai/api/rest/v2/generations",
      {
        public: false,
        model: "gpt-image-2",
        parameters: { quality: "LOW", prompt, quantity: 1, width: 1024, height: 1024, prompt_enhance: "OFF" },
      },
      {
        headers: {
          accept: "application/json",
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
        },
      }
    );
    // Leonardo answers some errors (e.g. 402 Insufficient tokens) with HTTP 200 and a GraphQL error array
    if (Array.isArray(res.data) && res.data[0]?.message) {
      throw { response: { data: res.data } };
    }
    const generationId =
      res.data?.generationId ?? res.data?.sdGenerationJob?.generationId ?? res.data?.generate?.generationId;
    if (!generationId) throw new Error(`No generationId returned: ${JSON.stringify(res.data).slice(0, 200)}`);
    return persist(await pollLeonardoJob(generationId, apiKey));
  },
});

const geminiImage = (apiKey: string): Provider => ({
  name: "Gemini",
  run: async (prompt) => {
    const ai = new GoogleGenAI({ apiKey });
    const model = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image";
    const response = await ai.models.generateContent({ model, contents: prompt });
    const parts = response.candidates?.[0]?.content?.parts || [];
    const image = parts.find((p: any) => p.inlineData?.data);
    if (!image?.inlineData?.data) throw new Error("Gemini returned no image");
    const mime = image.inlineData.mimeType || "image/png";
    return persist(`data:${mime};base64,${image.inlineData.data}`);
  },
});

const pollinations: Provider = {
  name: "Pollinations",
  run: async (prompt) => {
    const seed = Math.floor(Math.random() * 1_000_000);
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(
      prompt.slice(0, 900)
    )}?width=1024&height=1024&nologo=true&seed=${seed}`;
    // Download it first so a failure is caught here, not later in the browser
    const res = await axios.get(url, { responseType: "arraybuffer", timeout: 120_000 });
    const type = String(res.headers["content-type"] || "");
    if (!type.startsWith("image/")) throw new Error(`Unexpected response type: ${type || "none"}`);
    const b64 = Buffer.from(res.data).toString("base64");
    try {
      return await persist(`data:${type};base64,${b64}`);
    } catch {
      return url; // Cloudinary unavailable: the Pollinations URL itself is a working image link
    }
  },
};

export const generateImage = async (
  prompt: string
): Promise<{ url: string; provider: string; warnings: string[] }> => {
  const providers: Provider[] = [];
  if (process.env.LEONARDO_API_KEY) providers.push(leonardo(process.env.LEONARDO_API_KEY));
  if (process.env.GEMINI_API_KEY && process.env.DISABLE_GEMINI_IMAGE !== "true")
    providers.push(geminiImage(process.env.GEMINI_API_KEY));
  if (process.env.DISABLE_POLLINATIONS !== "true") providers.push(pollinations);

  const warnings: string[] = [];
  for (const provider of providers) {
    try {
      const url = await provider.run(prompt);
      console.log(`Image generated with ${provider.name}`);
      return { url, provider: provider.name, warnings };
    } catch (error: any) {
      const msg = `${provider.name}: ${describeError(error)}`;
      console.log("Image provider failed ->", msg);
      warnings.push(msg);
    }
  }
  throw new Error(warnings.length ? warnings.join(" | ") : "No image provider is configured");
};
