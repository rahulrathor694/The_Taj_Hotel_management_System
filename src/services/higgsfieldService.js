const env = require("../config/env");

const ANIMATION_PRESETS = [
  { id: "aurora-gold", label: "Royal Gold Aura", description: "Rotating golden halo and soft shimmer sweep" },
  { id: "pulse-crest", label: "Taj Crest Pulse", description: "Breathing heritage ring with subtle elevation" },
  { id: "silk-wave", label: "Silk Shimmer", description: "Warm silk gradient motion across profile card" },
];

function isConfigured() {
  return Boolean(env.higgsfield && env.higgsfield.credentials);
}

/**
 * Generate a profile motion video via @higgsfield/client/v2 when HF_CREDENTIALS is configured.
 * Falls back gracefully to built-in luxury CSS/JS motion presets when unconfigured or offline.
 */
async function generateProfileMotion({ prompt, imageUrl }) {
  if (!isConfigured()) {
    return {
      ok: false,
      mode: "css-fallback",
      message: "HF_CREDENTIALS is not set; using built-in luxury motion animations.",
    };
  }

  try {
    const { config, higgsfield } = await import("@higgsfield/client/v2");
    config({ credentials: env.higgsfield.credentials });

    const result = await higgsfield.subscribe("bytedance/seedance-2.5/text-to-video", {
      input: {
        prompt:
          prompt ||
          "Subtle luxury portrait lighting shimmer, warm golden hotel ambience, smooth gentle motion",
        ...(imageUrl ? { image_url: imageUrl } : {}),
        duration: 5,
        resolution: "720p",
        aspect_ratio: "16:9",
      },
      withPolling: true,
    });

    const status = String(result?.status || "unknown").toLowerCase();
    if (status !== "completed") {
      return {
        ok: false,
        mode: "css-fallback",
        message: `Higgsfield request status: ${status}`,
      };
    }

    const videoUrl =
      typeof result.video === "string"
        ? result.video
        : result.video?.url || result.video_url || result.output_url || "";

    return {
      ok: Boolean(videoUrl),
      mode: videoUrl ? "higgsfield" : "css-fallback",
      videoUrl,
      message: videoUrl ? "Generated Higgsfield motion video." : "No video URL returned.",
    };
  } catch (err) {
    return {
      ok: false,
      mode: "css-fallback",
      message: err.message || "Higgsfield request failed.",
    };
  }
}

module.exports = {
  ANIMATION_PRESETS,
  isConfigured,
  generateProfileMotion,
};
