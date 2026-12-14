export interface CompressedImageResult {
  dataUrl: string;
  mimeType: string;
  bytes: number;
}

export async function compressImageToDataUrl(
  file: File,
  options: { maxDimension?: number; maxBytes?: number; quality?: number } = {},
): Promise<CompressedImageResult> {
  const maxDimension = options.maxDimension ?? 960;
  const maxBytes = options.maxBytes ?? 240_000;
  let quality = options.quality ?? 0.82;

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode uploaded image file.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxDimension / Math.max(img.width, img.height, 1));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    const preferPng = file.type === 'image/png' && targetW <= 512 && targetH <= 512;
    let mimeType = preferPng ? 'image/png' : 'image/jpeg';

    if (mimeType === 'image/jpeg') {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    let dataUrl = canvas.toDataURL(mimeType, quality);

    // If PNG is still too large, switch to JPEG and iteratively lower quality
    if (dataUrl.length > maxBytes) {
      mimeType = 'image/jpeg';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      while (quality >= 0.42) {
        dataUrl = canvas.toDataURL(mimeType, quality);
        if (dataUrl.length <= maxBytes) break;
        quality -= 0.1;
      }
    }

    // Final downscale safeguard if still over budget
    if (dataUrl.length > maxBytes) {
      const shrinkCanvas = document.createElement('canvas');
      shrinkCanvas.width = Math.max(1, Math.round(targetW * 0.65));
      shrinkCanvas.height = Math.max(1, Math.round(targetH * 0.65));
      const sctx = shrinkCanvas.getContext('2d');
      if (sctx) {
        sctx.fillStyle = '#FFFFFF';
        sctx.fillRect(0, 0, shrinkCanvas.width, shrinkCanvas.height);
        sctx.drawImage(canvas, 0, 0, shrinkCanvas.width, shrinkCanvas.height);
        dataUrl = shrinkCanvas.toDataURL('image/jpeg', 0.68);
        mimeType = 'image/jpeg';
      }
    }

    return {
      dataUrl,
      mimeType,
      bytes: dataUrl.length,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function readTextFileExcerpt(file: File, maxChars = 1800): Promise<string> {
  const text = await file.text();
  return text.replace(/\s+/g, ' ').trim().slice(0, maxChars);
}

export function downloadDataUrl(filename: string, dataUrl: string) {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = 'text/plain;charset=utf-8',
) {
  const blob = new Blob([content], { type: mimeType });
  downloadBlob(filename, blob);
}
