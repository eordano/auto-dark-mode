// Runs in a dedicated Worker spawned by background.js.
// Receives an ImageBitmap (transferred, not copied), draws it onto an
// OffscreenCanvas, and computes average perceived luminance over a strided
// sample of pixels. Posts { brightness: 0..255 } back to the caller.
"use strict";

self.addEventListener("message", (e) => {
  const { bitmap, stride = 4 } = e.data || {};
  if (!bitmap) {
    self.postMessage({ error: "no bitmap provided" });
    return;
  }

  try {
    const { width, height } = bitmap;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    // Close early -- pixel data is already in the canvas.
    bitmap.close();

    const { data } = ctx.getImageData(0, 0, width, height);

    // Rec. 601 perceived luminance. Stride keeps the inner loop short;
    // at stride 4 on a 320xN image we sample ~6k pixels.
    let total = 0;
    let count = 0;
    for (let y = 0; y < height; y += stride) {
      const row = y * width * 4;
      for (let x = 0; x < width; x += stride) {
        const i = row + x * 4;
        total += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        count++;
      }
    }

    self.postMessage({
      brightness: count > 0 ? total / count : 255
    });
  } catch (err) {
    try { bitmap.close(); } catch (_) { /* already closed */ }
    self.postMessage({ error: String(err && err.message || err) });
  }
});
