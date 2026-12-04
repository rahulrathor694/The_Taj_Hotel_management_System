const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const env = require("../config/env");
const { getSupabaseAdmin } = require("../config/supabase");
const { verifyCsrfToken } = require("./csrf");

function createImageUploader(subfolder) {
  if (!/^[a-z]+$/.test(subfolder)) throw new Error("Invalid upload folder.");
  const parser = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 30 } });
  return { single: (fieldName) => (req, res, next) => {
    parser.single(fieldName)(req, res, async (err) => {
      if (err) return next(err);
      let csrfPassed = false;
      verifyCsrfToken(req, res, () => { csrfPassed = true; });
      if (!csrfPassed) return;
      if (!req.file) return next();
      try {
        const sharp = require("sharp");
        const image = sharp(req.file.buffer, { limitInputPixels: 40000000, animated: false });
        const meta = await image.metadata();
        if (!["jpeg", "png", "webp"].includes(meta.format)) throw new Error("Upload a valid JPEG, PNG or WebP image.");
        const buffer = await image.rotate().resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true }).webp({ quality: 84 }).toBuffer();
        const filename = `${crypto.randomBytes(16).toString("hex")}.webp`;
        const objectPath = `${subfolder}/${filename}`;
        if (env.isVercel) {
          const supabase = getSupabaseAdmin();
          if (!supabase) throw new Error("Persistent image storage is not configured.");
          const { error } = await supabase.storage.from(env.supabase.bucket).upload(objectPath, buffer, { contentType: "image/webp", upsert: false });
          if (error) throw new Error("Image storage upload failed.");
          req.file.storedPath = supabase.storage.from(env.supabase.bucket).getPublicUrl(objectPath).data.publicUrl;
        } else {
          const targetDir = path.join(env.uploadsDir, subfolder);
          await fs.mkdir(targetDir, { recursive: true });
          await fs.writeFile(path.join(targetDir, filename), buffer, { flag: "wx" });
          req.file.storedPath = objectPath;
        }
        req.file.filename = filename;
        req.file.mimetype = "image/webp";
        delete req.file.buffer;
        next();
      } catch { next(new Error("The image could not be validated or stored. Use a JPEG, PNG or WebP up to 5 MB.")); }
    });
  } };
}
module.exports = { createImageUploader };
