import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config, higgsfield } from "@higgsfield/client/v2";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
dotenv.config({ path: path.join(projectRoot, ".env.local") });
dotenv.config({ path: path.join(projectRoot, ".env") });

const credentials = process.env.HF_CREDENTIALS;
if (!credentials) {
  console.error("HF_CREDENTIALS is missing. Add a rotated Higgsfield key to .env.local and retry.");
  process.exit(1);
}

config({ credentials });

try {
  const result = await higgsfield.subscribe(
    "bytedance/seedance-2.5/text-to-video",
    {
      input: {
        prompt: "A cinematic scene at sunset",
        duration: 5,
        resolution: "720p",
        aspect_ratio: "16:9",
      },
      withPolling: true,
    }
  );

  const status = String(result?.status || "unknown").toLowerCase();
  if (status !== "completed") {
    const label = status === "nsfw" || status === "moderated" ? "moderated" : status;
    console.error(`Seedance request did not complete successfully (status: ${label}).`);
    process.exitCode = 1;
  } else {
    const videoUrl = typeof result.video === "string"
      ? result.video
      : result.video?.url || result.video_url || result.output_url || "";
    if (!videoUrl) {
      console.error("Seedance reported completion but returned no video URL.");
      process.exitCode = 1;
    } else {
      console.log(`Generated video URL: ${videoUrl}`);
    }
  }
} catch (error) {
  const code = error?.status || error?.code;
  console.error(`Seedance request failed${code ? ` (code: ${code})` : ""}.`);
  process.exitCode = 1;
}
