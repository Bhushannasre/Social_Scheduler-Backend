// Writing rules per platform, used to tailor AI-generated posts.
// `maxChars` is the platform's hard limit; the client shows the same numbers.
export const PLATFORM_RULES: Record<string, { label: string; maxChars: number; guide: string }> = {
  twitter: {
    label: "X (Twitter)",
    maxChars: 280,
    guide:
      "Max 280 characters INCLUDING hashtags. Punchy hook, one idea, 1-2 hashtags, at most 1 emoji. No line-break walls.",
  },
  linkedin: {
    label: "LinkedIn",
    maxChars: 3000,
    guide:
      "Professional and insightful. Strong first-line hook, then short paragraphs (1-2 sentences each) separated by blank lines. 120-250 words. End with a question or call to action. 3-5 relevant hashtags at the end. Minimal emojis.",
  },
  facebook: {
    label: "Facebook",
    maxChars: 2000,
    guide:
      "Conversational and warm, 40-100 words. Speak directly to the reader, end with a question that invites comments. 1-3 hashtags. A couple of emojis are fine.",
  },
  instagram: {
    label: "Instagram",
    maxChars: 2200,
    guide:
      "Visual, energetic caption. Catchy first line (it is cut off in the feed), short lines with line breaks, emojis welcome, a call to action (e.g. 'link in bio', 'save this'). Put 8-15 relevant hashtags in a block at the very end.",
  },
};

export const supportedPlatform = (p: string) => p in PLATFORM_RULES;
