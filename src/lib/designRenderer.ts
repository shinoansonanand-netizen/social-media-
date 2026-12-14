import {
  DIMENSION_PRESETS,
  type Business,
  type CarouselSlideSpec,
  type DimensionPreset,
  type GeneratedPost,
  type PostDesignSpec,
} from '../types';

function loadImageSafe(src?: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function resolveFontFamily(pref?: string): string {
  const lower = (pref || '').toLowerCase();
  if (lower.includes('serif') || lower.includes('editorial') || lower.includes('luxury')) {
    return 'Georgia, "Times New Roman", serif';
  }
  if (lower.includes('mono') || lower.includes('tech')) {
    return 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
  }
  return 'Inter, "Plus Jakarta Sans", system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const cleaned = hex.replace('#', '').trim();
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((c) => c + c)
          .join('')
      : cleaned.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return { r: 109, g: 40, b: 217 };
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function rgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function isLightHex(hex: string): boolean {
  const { r, g, b } = hexToRgb(hex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
  radius = 0,
) {
  ctx.save();
  if (radius > 0) {
    drawRoundedRect(ctx, x, y, w, h, radius);
    ctx.clip();
  } else {
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
  }

  const imgRatio = img.width / Math.max(img.height, 1);
  const boxRatio = w / Math.max(h, 1);
  let drawW = w;
  let drawH = h;
  let drawX = x;
  let drawY = y;

  if (imgRatio > boxRatio) {
    drawH = h;
    drawW = h * imgRatio;
    drawX = x - (drawW - w) / 2;
  } else {
    drawW = w;
    drawH = w / imgRatio;
    drawY = y - (drawH - h) / 2;
  }

  ctx.drawImage(img, drawX, drawY, drawW, drawH);
  ctx.restore();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = (text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length === maxLines - 1) break;
    }
  }
  lines.push(current);

  if (lines.length > maxLines) {
    return lines.slice(0, maxLines);
  }
  return lines;
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  primary: string,
  secondary: string,
  accent: string,
  bgStyle: PostDesignSpec['backgroundStyle'],
) {
  if (bgStyle === 'light_clean') {
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, w, h);
    // Subtle corner geometric wash
    const grad = ctx.createRadialGradient(w * 0.88, h * 0.12, 20, w * 0.88, h * 0.12, w * 0.65);
    grad.addColorStop(0, rgba(primary, 0.12));
    grad.addColorStop(1, rgba(primary, 0));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  } else if (bgStyle === 'solid_dark') {
    ctx.fillStyle = '#0B1120';
    ctx.fillRect(0, 0, w, h);
    const grad = ctx.createRadialGradient(w * 0.85, h * 0.15, 20, w * 0.85, h * 0.15, w * 0.72);
    grad.addColorStop(0, rgba(primary, 0.28));
    grad.addColorStop(1, rgba(primary, 0));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  } else if (bgStyle === 'gradient_brand') {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, primary);
    grad.addColorStop(1, secondary || '#0F172A');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  } else {
    ctx.fillStyle = primary;
    ctx.fillRect(0, 0, w, h);
    const grad = ctx.createLinearGradient(0, h * 0.55, w, h);
    grad.addColorStop(0, rgba('#000000', 0));
    grad.addColorStop(1, rgba('#000000', 0.28));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  // Subtle architectural grid lines
  ctx.save();
  const gridColor = bgStyle === 'light_clean' ? rgba('#0F172A', 0.04) : rgba('#FFFFFF', 0.05);
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  const step = Math.round(w / 9);
  for (let gx = step; gx < w; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
    ctx.stroke();
  }
  // Accent structural ring in top-right
  ctx.strokeStyle = rgba(accent, bgStyle === 'light_clean' ? 0.22 : 0.18);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(w * 0.92, h * 0.08, Math.min(w, h) * 0.16, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawBrandHeader(
  ctx: CanvasRenderingContext2D,
  business: Business,
  logoImg: HTMLImageElement | null,
  x: number,
  y: number,
  isLightBg: boolean,
  primary: string,
  fontFamily: string,
  rightBadgeText?: string,
  canvasWidth = 1080,
) {
  const fg = isLightBg ? '#0F172A' : '#FFFFFF';
  const muted = isLightBg ? '#475569' : 'rgba(255,255,255,0.72)';

  let textStartX = x;
  if (logoImg) {
    const logoBox = 64;
    drawRoundedRect(ctx, x, y, logoBox, logoBox, 14);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    drawImageCover(ctx, logoImg, x + 4, y + 4, logoBox - 8, logoBox - 8, 10);
    textStartX = x + logoBox + 18;
  } else {
    const logoBox = 56;
    drawRoundedRect(ctx, x, y, logoBox, logoBox, 14);
    ctx.fillStyle = isLightBg ? primary : 'rgba(255,255,255,0.16)';
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 28px ${fontFamily}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText((business.name || 'S').slice(0, 1).toUpperCase(), x + logoBox / 2, y + logoBox / 2 + 1);
    ctx.textAlign = 'left';
    textStartX = x + logoBox + 16;
  }

  ctx.textBaseline = 'top';
  ctx.fillStyle = fg;
  ctx.font = `700 24px ${fontFamily}`;
  ctx.fillText((business.name || 'Brand').slice(0, 32), textStartX, y + 8);

  ctx.fillStyle = muted;
  ctx.font = `500 17px ${fontFamily}`;
  ctx.fillText((business.category || 'Official Brand').slice(0, 38), textStartX, y + 38);

  if (rightBadgeText) {
    ctx.font = `600 18px ${fontFamily}`;
    const tw = ctx.measureText(rightBadgeText).width;
    const bx = canvasWidth - x - tw - 32;
    drawRoundedRect(ctx, bx, y + 10, tw + 32, 42, 10);
    ctx.fillStyle = isLightBg ? rgba(primary, 0.1) : 'rgba(255,255,255,0.14)';
    ctx.fill();
    ctx.fillStyle = isLightBg ? primary : '#FFFFFF';
    ctx.textBaseline = 'middle';
    ctx.fillText(rightBadgeText, bx + 16, y + 31);
  }
}

function drawCtaButton(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  accent: string,
  isLightBg: boolean,
  fontFamily: string,
) {
  const cleanLabel = (label || 'Learn More').trim().slice(0, 32);
  ctx.font = `700 24px ${fontFamily}`;
  const tw = ctx.measureText(cleanLabel).width;
  const btnW = Math.max(210, tw + 68);
  const btnH = 66;
  const fill = isLightBg ? accent : '#FFFFFF';
  const textFill = isLightBg ? (isLightHex(accent) ? '#0F172A' : '#FFFFFF') : '#0F172A';

  drawRoundedRect(ctx, x, y, btnW, btnH, 14);
  ctx.fillStyle = fill;
  ctx.fill();

  ctx.fillStyle = textFill;
  ctx.textBaseline = 'middle';
  ctx.fillText(`${cleanLabel}  →`, x + 28, y + btnH / 2 + 1);
  return btnH;
}

export interface RenderDesignInput {
  business: Business;
  spec: PostDesignSpec;
  dimensionPreset: DimensionPreset;
  photoDataUrl?: string;
  storyInteractive?: GeneratedPost['storyInteractive'];
  slideIndicator?: string;
}

export async function renderPostDesignToDataUrl(input: RenderDesignInput): Promise<string> {
  const preset = DIMENSION_PRESETS[input.dimensionPreset] || DIMENSION_PRESETS.ig_square;
  const w = preset.width;
  const h = preset.height;
  const isLandscape = w > h;
  const isTall = h > w * 1.4;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable');

  const primary = input.business.primaryColor || '#6D28D9';
  const secondary = input.business.secondaryColor || '#0F172A';
  const accent = input.spec.accentColor || primary;
  const isLightBg = input.spec.backgroundStyle === 'light_clean';
  const fg = isLightBg ? '#0F172A' : '#FFFFFF';
  const subFg = isLightBg ? '#334155' : 'rgba(255,255,255,0.84)';
  const fontFamily = resolveFontFamily(input.business.typographyPreference);

  const [logoImg, photoImg] = await Promise.all([
    loadImageSafe(input.business.logoDataUrl),
    loadImageSafe(input.photoDataUrl),
  ]);

  drawBackground(ctx, w, h, primary, secondary, accent, input.spec.backgroundStyle);

  const pad = isLandscape ? 64 : 76;

  // Frame border for minimal_frame layout
  if (input.spec.layout === 'minimal_frame') {
    ctx.save();
    ctx.strokeStyle = isLightBg ? rgba('#0F172A', 0.14) : rgba('#FFFFFF', 0.24);
    ctx.lineWidth = 3;
    drawRoundedRect(ctx, 34, 34, w - 68, h - 68, 22);
    ctx.stroke();
    ctx.restore();
  }

  // Brand Header
  drawBrandHeader(
    ctx,
    input.business,
    logoImg,
    pad,
    pad - 6,
    isLightBg,
    primary,
    fontFamily,
    input.slideIndicator || input.spec.eyebrow?.slice(0, 26),
    w,
  );

  // Content layout geometry
  if (photoImg && (input.spec.layout === 'editorial_split' || isLandscape)) {
    // Split layout: text left, crisp image right (landscape) OR image top, text bottom (square/portrait)
    if (isLandscape) {
      const photoW = Math.round(w * 0.42);
      const photoH = h - pad * 2 - 44;
      const photoX = w - pad - photoW;
      const photoY = pad + 56;
      drawImageCover(ctx, photoImg, photoX, photoY, photoW, photoH, 24);
      ctx.strokeStyle = isLightBg ? rgba('#0F172A', 0.08) : rgba('#FFFFFF', 0.18);
      ctx.lineWidth = 2;
      drawRoundedRect(ctx, photoX, photoY, photoW, photoH, 24);
      ctx.stroke();

      const textW = photoX - pad - 44;
      let cursorY = pad + 92;

      ctx.fillStyle = fg;
      ctx.font = `800 46px ${fontFamily}`;
      ctx.textBaseline = 'top';
      const headLines = wrapText(ctx, input.spec.headline, textW, 3);
      for (const line of headLines) {
        ctx.fillText(line, pad, cursorY);
        cursorY += 56;
      }

      cursorY += 16;
      ctx.fillStyle = subFg;
      ctx.font = `400 24px ${fontFamily}`;
      const subLines = wrapText(ctx, input.spec.subheadline, textW, 3);
      for (const line of subLines) {
        ctx.fillText(line, pad, cursorY);
        cursorY += 34;
      }

      drawCtaButton(ctx, input.spec.ctaLabel, pad, h - pad - 68, accent, isLightBg, fontFamily);
    } else {
      // Portrait / Square split: framed hero visual in upper-middle, typography cleanly anchored below
      const photoY = pad + 96;
      const photoH = isTall ? Math.round(h * 0.36) : Math.round(h * 0.39);
      const photoW = w - pad * 2;
      drawImageCover(ctx, photoImg, pad, photoY, photoW, photoH, 26);
      ctx.strokeStyle = isLightBg ? rgba('#0F172A', 0.08) : rgba('#FFFFFF', 0.18);
      ctx.lineWidth = 2;
      drawRoundedRect(ctx, pad, photoY, photoW, photoH, 26);
      ctx.stroke();

      let cursorY = photoY + photoH + 44;
      ctx.fillStyle = fg;
      ctx.font = `800 ${isTall ? 64 : 54}px ${fontFamily}`;
      ctx.textBaseline = 'top';
      const headLines = wrapText(ctx, input.spec.headline, w - pad * 2, 3);
      for (const line of headLines) {
        ctx.fillText(line, pad, cursorY);
        cursorY += isTall ? 76 : 64;
      }

      cursorY += 16;
      ctx.fillStyle = subFg;
      ctx.font = `400 ${isTall ? 30 : 26}px ${fontFamily}`;
      const subLines = wrapText(ctx, input.spec.subheadline, w - pad * 2, 3);
      for (const line of subLines) {
        ctx.fillText(line, pad, cursorY);
        cursorY += isTall ? 42 : 36;
      }

      drawCtaButton(ctx, input.spec.ctaLabel, pad, h - pad - 96, accent, isLightBg, fontFamily);
    }
  } else if (photoImg && input.spec.layout === 'product_spotlight') {
    // Full-bleed darkened hero visual with editorial typography card at bottom
    const photoY = pad + 90;
    const photoH = h - photoY - pad - 44;
    drawImageCover(ctx, photoImg, pad, photoY, w - pad * 2, photoH, 28);

    const scrim = ctx.createLinearGradient(0, photoY + photoH * 0.28, 0, photoY + photoH);
    scrim.addColorStop(0, 'rgba(11,17,32,0)');
    scrim.addColorStop(0.55, 'rgba(11,17,32,0.72)');
    scrim.addColorStop(1, 'rgba(11,17,32,0.94)');
    ctx.save();
    drawRoundedRect(ctx, pad, photoY, w - pad * 2, photoH, 28);
    ctx.clip();
    ctx.fillStyle = scrim;
    ctx.fillRect(pad, photoY, w - pad * 2, photoH);
    ctx.restore();

    const innerPad = pad + 44;
    const textMaxW = w - innerPad * 2;
    let cursorY = photoY + photoH - 295;

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 ${isTall ? 60 : 50}px ${fontFamily}`;
    ctx.textBaseline = 'top';
    const headLines = wrapText(ctx, input.spec.headline, textMaxW, 3);
    for (const line of headLines) {
      ctx.fillText(line, innerPad, cursorY);
      cursorY += isTall ? 70 : 60;
    }
    cursorY += 12;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = `400 25px ${fontFamily}`;
    const subLines = wrapText(ctx, input.spec.subheadline, textMaxW, 2);
    for (const line of subLines) {
      ctx.fillText(line, innerPad, cursorY);
      cursorY += 34;
    }

    drawCtaButton(ctx, input.spec.ctaLabel, innerPad, photoY + photoH - 94, accent, false, fontFamily);
  } else {
    // Bold Poster / Typography-First Editorial Layout
    const maxW = w - pad * 2;
    let cursorY = isLandscape ? pad + 92 : isTall ? h * 0.24 : h * 0.23;

    // Accent bar above headline
    drawRoundedRect(ctx, pad, cursorY - 26, 76, 8, 4);
    ctx.fillStyle = isLightBg ? accent : '#FFFFFF';
    ctx.fill();

    const headlineSize = isLandscape ? 54 : isTall ? 84 : 70;
    ctx.fillStyle = fg;
    ctx.font = `800 ${headlineSize}px ${fontFamily}`;
    ctx.textBaseline = 'top';
    const headLines = wrapText(ctx, input.spec.headline, maxW, isLandscape ? 3 : 4);
    for (const line of headLines) {
      ctx.fillText(line, pad, cursorY);
      cursorY += Math.round(headlineSize * 1.15);
    }

    cursorY += 24;
    const subSize = isLandscape ? 26 : isTall ? 36 : 30;
    ctx.fillStyle = subFg;
    ctx.font = `400 ${subSize}px ${fontFamily}`;
    const subLines = wrapText(ctx, input.spec.subheadline, maxW, 3);
    for (const line of subLines) {
      ctx.fillText(line, pad, cursorY);
      cursorY += Math.round(subSize * 1.38);
    }

    // Optional Story Interactive Sticker Box
    if (input.storyInteractive && isTall) {
      const boxY = Math.max(cursorY + 42, h * 0.62);
      const boxW = maxW;
      const boxH = input.storyInteractive.options?.length ? 235 : 155;
      drawRoundedRect(ctx, pad, boxY, boxW, boxH, 24);
      ctx.fillStyle = isLightBg ? '#FFFFFF' : 'rgba(255,255,255,0.12)';
      ctx.fill();
      ctx.strokeStyle = isLightBg ? rgba(primary, 0.24) : 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = isLightBg ? primary : '#FFFFFF';
      ctx.font = `700 22px ${fontFamily}`;
      ctx.fillText(
        input.storyInteractive.interactiveType.replace('_', ' ').toUpperCase(),
        pad + 32,
        boxY + 26,
      );

      ctx.fillStyle = fg;
      ctx.font = `700 30px ${fontFamily}`;
      const promptLines = wrapText(ctx, input.storyInteractive.prompt, boxW - 64, 2);
      promptLines.forEach((l, idx) => {
        ctx.fillText(l, pad + 32, boxY + 64 + idx * 38);
      });

      if (input.storyInteractive.options?.length) {
        const opts = input.storyInteractive.options.slice(0, 2);
        const optW = (boxW - 84) / opts.length;
        opts.forEach((opt, idx) => {
          const ox = pad + 32 + idx * (optW + 20);
          const oy = boxY + 150;
          drawRoundedRect(ctx, ox, oy, optW, 56, 14);
          ctx.fillStyle = isLightBg ? rgba(primary, 0.1) : '#FFFFFF';
          ctx.fill();
          ctx.fillStyle = isLightBg ? primary : '#0F172A';
          ctx.font = `700 24px ${fontFamily}`;
          ctx.textBaseline = 'middle';
          ctx.fillText(opt.slice(0, 22), ox + 20, oy + 28);
          ctx.textBaseline = 'top';
        });
      }
    }

    drawCtaButton(
      ctx,
      input.spec.ctaLabel,
      pad,
      h - pad - (isLandscape ? 64 : 96),
      accent,
      isLightBg,
      fontFamily,
    );
  }

  // Subtle footer watermark / website
  const footerText = input.business.website
    ? input.business.website.replace(/^https?:\/\//, '')
    : `${input.business.name} • Official`;
  ctx.fillStyle = isLightBg ? '#64748B' : 'rgba(255,255,255,0.65)';
  ctx.font = `500 18px ${fontFamily}`;
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'right';
  ctx.fillText(footerText.slice(0, 44), w - pad, h - pad + 26);
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}

export async function renderCarouselSlideToDataUrl(input: {
  business: Business;
  baseSpec: PostDesignSpec;
  slide: CarouselSlideSpec;
  totalSlides: number;
  dimensionPreset: DimensionPreset;
  photoDataUrl?: string;
}): Promise<string> {
  const slideSpec: PostDesignSpec = {
    ...input.baseSpec,
    headline: input.slide.headline,
    subheadline: input.slide.body,
    ctaLabel:
      input.slide.cta ||
      (input.slide.slideNumber === input.totalSlides ? input.baseSpec.ctaLabel : 'Swipe Next'),
    eyebrow: `SLIDE ${String(input.slide.slideNumber).padStart(2, '0')} / ${String(input.totalSlides).padStart(2, '0')}`,
  };
  return renderPostDesignToDataUrl({
    business: input.business,
    spec: slideSpec,
    dimensionPreset: input.dimensionPreset,
    photoDataUrl: input.slide.slideNumber === 1 ? input.photoDataUrl : undefined,
    slideIndicator: `${String(input.slide.slideNumber).padStart(2, '0')} / ${String(input.totalSlides).padStart(2, '0')}`,
  });
}
