const env = require("../config/env");

const ANIMATION_PRESETS = [
  { id: "aurora-gold", label: "Royal Gold Aura", description: "Rotating golden halo and soft shimmer sweep" },
  { id: "pulse-crest", label: "Taj Crest Pulse", description: "Breathing heritage ring with subtle elevation" },
  { id: "silk-wave", label: "Silk Shimmer", description: "Warm silk gradient motion across profile card" },
];

function isConfigured() {
  return Boolean(env.higgsfield.keyId && env.higgsfield.keySecret);
}

/**
 * Trigger or check a Higgsfield motion generation request when credentials are present.
 * Falls back gracefully to local CSS/JS animation presets if offline or unconfigured.
 */
async function generateProfileMotion({ prompt, imageUrl }) {
  if (!isConfigured()) {
    return {
      ok: false,
      mode: "css-fallback",
      message: "Higgsfield API credentials not set; using built-in luxury motion animations.",
    };
  }

  try {
    const response = await fetch("https://platform.higgsfield.ai/v1/generations", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "hf-api-key": env.higgsfield.keyId,
        "hf-secret": env.higgsfield.keySecret,
      },
      body: JSON.stringify({
        prompt: prompt || "Subtle luxury portrait lighting shimmer, warm golden hotel ambience, smooth gentle motion",
        input_image: imageUrl || undefined,
      }),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      return {
        ok: false,
        mode: "css-fallback",
        status: response.status,
        message: `Higgsfield API returned ${response.status}${text ? `: ${text.slice(0, 120)}` : ""}`,
      };
    }

    const data = await response.json();
    return {
      ok: true,
      mode: "higgsfield",
      jobId: data.id || data.job_id || null,
      videoUrl: data.video_url || data.output_url || data.url || "",
      raw: data,
    };
  } catch (err) {
    return {
      ok: false,
      mode: "css-fallback",
      message: err.message,
    };
  }
}

module.exports = {
  ANIMATION_PRESETS,
  isConfigured,
  generateProfileMotion,
};
