// Helpers of the media library (V5.1.5) that need no React: sizes, types,
// upload with progress, and making very large photos lighter before upload.
import { currentCsrf } from "./api";

export const KINDS = [
  ["image", "صور"],
  ["video", "فيديو"],
  ["audio", "صوت"],
  ["pdf", "PDF"],
];
export const KIND_LABEL = Object.fromEntries(KINDS);
// What the server accepts (it checks again, by the file's real bytes).
export const ACCEPT = {
  "image/jpeg": "image",
  "image/png": "image",
  "image/webp": "image",
  "video/mp4": "video",
  "video/webm": "video",
  "audio/mpeg": "audio",
  "audio/mp3": "audio",
  "audio/ogg": "audio",
  "application/pdf": "pdf",
};
export const ACCEPT_ATTR = ".jpg,.jpeg,.png,.webp,.mp4,.webm,.mp3,.ogg,.pdf";

export function formatBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} بايت`;
  if (v < 1024 ** 2) return `${(v / 1024).toFixed(0)} ك.ب`;
  if (v < 1024 ** 3) return `${(v / 1024 ** 2).toFixed(1)} م.ب`;
  return `${(v / 1024 ** 3).toFixed(2)} ج.ب`;
}

/** The kind of a chosen file, or null when it is not allowed. */
export function kindOfFile(file) {
  const byType = ACCEPT[file.type];
  if (byType) return byType;
  const ext = (file.name.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
  return { jpg: "image", jpeg: "image", png: "image", webp: "image", mp4: "video", webm: "video", mp3: "audio", ogg: "audio", pdf: "pdf" }[ext] || null;
}

/** The type to send: the browser's, or one from the extension. */
export function mimeOfFile(file) {
  if (ACCEPT[file.type]) return file.type === "audio/mp3" ? "audio/mpeg" : file.type;
  const ext = (file.name.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
  return { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", ogg: "audio/ogg", pdf: "application/pdf" }[ext] || file.type;
}

/** Why a file cannot be uploaded (Arabic), or "". */
export function fileProblem(file, maxBytes = {}) {
  const kind = kindOfFile(file);
  if (!kind) return "نوع غير مسموح. المسموح: JPG وPNG وWebP وMP4 وWebM وMP3 وOGG وPDF.";
  const max = maxBytes[kind];
  if (max && file.size > max) return `أكبر من الحد (${formatBytes(max)}).`;
  if (!file.size) return "الملف فارغ.";
  return "";
}

const MAX_SIDE = 2560;
/**
 * A photo wider or taller than 2560 px, or over 2 MB, is redrawn at most
 * 2560 px on its long side (enough for a full screen and a map detail) and
 * kept only if it is lighter. The redraw also drops hidden camera data
 * (location, device). Returns the original file otherwise.
 */
export async function lighterImage(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || typeof createImageBitmap !== "function") return file;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  const side = Math.max(bitmap.width, bitmap.height);
  if (side <= MAX_SIDE && file.size <= 2 * 1024 * 1024) {
    bitmap.close?.();
    return file;
  }
  const scale = Math.min(1, MAX_SIDE / side);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  // PNG keeps sharp lines and text (maps, diagrams); photos become WebP.
  const type = file.type === "image/png" && file.size <= 4 * 1024 * 1024 ? "image/png" : "image/webp";
  const blob = await new Promise((r) => canvas.toBlob(r, type, 0.9));
  if (!blob || blob.size >= file.size || blob.type !== type) return file;
  const ext = type === "image/png" ? "png" : "webp";
  return new File([blob], file.name.replace(/\.[a-z0-9]+$/i, "") + "." + ext, { type });
}

/**
 * Uploads one file; `onProgress(0..1)` as it goes. Resolves with the media
 * record, rejects with an Error carrying the server's Arabic message.
 * `signal` (AbortSignal) cancels it.
 */
export function uploadWithProgress(file, { onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/admin/media");
    xhr.setRequestHeader("Content-Type", mimeOfFile(file));
    xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name));
    xhr.setRequestHeader("X-CSRF-Token", currentCsrf());
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText || "{}");
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(data.media);
      else reject(Object.assign(new Error(data.error || "تعذّر رفع الملف."), { status: xhr.status, reason: data.reason }));
    };
    xhr.onerror = () => reject(new Error("انقطع الاتصال أثناء الرفع. حاول مرة أخرى."));
    xhr.onabort = () => reject(Object.assign(new Error("أُلغي الرفع."), { aborted: true }));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}
