const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const env = require("../config/env");
const { ensureStorageBucket, getSupabaseAdmin } = require("../config/supabase");

const ALLOWED_EXT = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const MAX_SIZE_BYTES = 5 * 1024 * 1024;

function createImageUploader(subfolder) {
  // Vercel's function filesystem is read-only and is not persistent between invocations.
  const useMemory = env.isVercel;
  const supabase = useMemory ? getSupabaseAdmin() : null;
  const targetDir = path.join(env.uploadsDir, subfolder);
  if (!useMemory) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  const storage = useMemory
    ? multer.memoryStorage()
    : multer.diskStorage({
        destination: (_req, _file, cb) => cb(null, targetDir),
        filename: (_req, file, cb) => {
          const ext = path.extname(file.originalname || "").toLowerCase();
          const base = path
            .basename(file.originalname || "image", ext)
            .replace(/[^a-zA-Z0-9_-]/g, "_")
            .slice(0, 40);
          const unique = crypto.randomBytes(4).toString("hex");
          cb(null, `${base}_${unique}${ext}`);
        },
      });

  const fileFilter = (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
      return cb(new Error("Only JPG, JPEG, PNG, and WEBP images are allowed."));
    }
    return cb(null, true);
  };

  const uploader = multer({
    storage,
    fileFilter,
    limits: { fileSize: MAX_SIZE_BYTES },
  });

  const single = (fieldName) => {
    const mw = uploader.single(fieldName);
    return (req, res, next) => {
      mw(req, res, async (err) => {
        if (err) return next(err);
        if (!req.file) return next();

        if (useMemory && req.file.buffer) {
          if (!supabase) {
            return next(new Error("Image uploads require Supabase Storage on Vercel."));
          }
          try {
            await ensureStorageBucket();
            const ext = path.extname(req.file.originalname || "").toLowerCase();
            const unique = crypto.randomBytes(6).toString("hex");
            const objectPath = `${subfolder}/${Date.now()}_${unique}${ext}`;
            const { error } = await supabase.storage
              .from(env.supabase.bucket)
              .upload(objectPath, req.file.buffer, { contentType: req.file.mimetype, upsert: true });
            if (error) return next(new Error(`Storage upload failed: ${error.message}`));
            const { data } = supabase.storage.from(env.supabase.bucket).getPublicUrl(objectPath);
            req.file.storedPath = data.publicUrl;
          } catch (uploadErr) {
            return next(uploadErr);
          }
        } else {
          req.file.storedPath = `${subfolder}/${req.file.filename}`;
        }
        return next();
      });
    };
  };

  return { single };
}

module.exports = { createImageUploader };
