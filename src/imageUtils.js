// Downscale + re-encode a photo so it stays well under API limits while keeping handwriting legible.
const MAX_SIDE = 2000;

export async function prepareImage(source) {
  const bitmap = await loadBitmap(source);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);

  const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
  return { dataUrl, base64: dataUrl.split(",")[1], mediaType: "image/jpeg" };
}

async function loadBitmap(source) {
  if (source instanceof HTMLCanvasElement) return source;
  // createImageBitmap honours EXIF orientation in modern browsers.
  if ("createImageBitmap" in window) {
    try {
      return await createImageBitmap(source, { imageOrientation: "from-image" });
    } catch {
      /* fall through */
    }
  }
  const url = URL.createObjectURL(source);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Turn a prepared photo clockwise by 90, 180 or 270 degrees.
export async function rotateImage(photo, degrees) {
  const img = new Image();
  img.src = photo.dataUrl;
  await img.decode();
  const quarter = ((degrees / 90) % 4 + 4) % 4;
  const canvas = document.createElement("canvas");
  canvas.width = quarter % 2 ? img.height : img.width;
  canvas.height = quarter % 2 ? img.width : img.height;
  const ctx = canvas.getContext("2d");
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((quarter * Math.PI) / 2);
  ctx.drawImage(img, -img.width / 2, -img.height / 2);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
  return { dataUrl, base64: dataUrl.split(",")[1], mediaType: "image/jpeg" };
}

// Cut a figure out of the photo. box = [ymin, xmin, ymax, xmax] on a 0-1000 scale.
export async function cropFigure(dataUrl, box, maxSide = 900) {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const pad = 15; // a little margin so labels at the edge aren't cut
  const y0 = Math.max(0, ((box[0] - pad) / 1000) * H);
  const x0 = Math.max(0, ((box[1] - pad) / 1000) * W);
  const y1 = Math.min(H, ((box[2] + pad) / 1000) * H);
  const x1 = Math.min(W, ((box[3] + pad) / 1000) * W);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 8 || h < 8) return null;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, x0, y0, w, h, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.88);
}
