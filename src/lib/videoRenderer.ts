import type { Business, VideoSceneSpec } from '../types';

export interface RenderVideoOptions {
  business: Business;
  title: string;
  aspectRatio: '9:16' | '16:9' | '1:1';
  scenes: VideoSceneSpec[];
  endingCta: string;
  photoDataUrls?: string[];
  voiceOverBase64Wav?: string;
  onProgress?: (percent: number, stage: string) => void;
}

export interface RenderedVideoOutput {
  blob: Blob;
  objectUrl: string;
  mimeType: string;
  durationSeconds: number;
}

function loadImage(src?: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function base64WavToBlob(base64: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'audio/wav' });
}

function formatSrtTime(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = Math.floor(totalSeconds % 60);
  const ms = Math.round((totalSeconds - Math.floor(totalSeconds)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function buildSrtFromScenes(scenes: VideoSceneSpec[]): string {
  let cursor = 0;
  return scenes
    .map((scene, idx) => {
      const start = cursor;
      const dur = Math.max(2, Number(scene.durationSeconds) || 4);
      const end = start + dur;
      cursor = end;
      return `${idx + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${scene.subtitleText || scene.headline}\n`;
    })
    .join('\n');
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number) {
  const words = (text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let line = words[0];
  for (let i = 1; i < words.length; i++) {
    const test = `${line} ${words[i]}`;
    if (ctx.measureText(test).width <= maxW) {
      line = test;
    } else {
      lines.push(line);
      line = words[i];
      if (lines.length === maxLines - 1) break;
    }
  }
  lines.push(line);
  return lines.slice(0, maxLines);
}

function drawRoundedBox(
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

export async function renderMarketingVideo(
  options: RenderVideoOptions,
): Promise<RenderedVideoOutput> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('This browser does not support MediaRecorder video encoding.');
  }

  const width = options.aspectRatio === '16:9' ? 1280 : 720;
  const height = options.aspectRatio === '9:16' ? 1280 : 720;

  options.onProgress?.(6, 'Loading brand assets & media frames...');

  const [logoImg, ...photoImgs] = await Promise.all([
    loadImage(options.business.logoDataUrl),
    ...(options.photoDataUrls || []).slice(0, 6).map((url) => loadImage(url)),
  ]);
  const validPhotos = photoImgs.filter((img): img is HTMLImageElement => Boolean(img));

  const scenes =
    options.scenes.length > 0
      ? options.scenes
      : [
          {
            sceneNumber: 1,
            durationSeconds: 5,
            headline: options.title,
            subtitleText: options.endingCta,
            narrationLine: options.title,
            visualDirection: 'Brand spotlight',
            motionCue: 'zoom_in' as const,
          },
        ];

  // Build scene timeline (cap total real-time render length cleanly to 32s max for responsive UX)
  const rawTotal = scenes.reduce((acc, s) => acc + Math.max(2, Number(s.durationSeconds) || 4), 0);
  const scaleFactor = rawTotal > 30 ? 30 / rawTotal : 1;
  const timeline = scenes.map((s) => ({
    ...s,
    renderSec: Math.max(2, (Number(s.durationSeconds) || 4) * scaleFactor),
  }));
  const totalSec = timeline.reduce((acc, s) => acc + s.renderSec, 0);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to initialize video canvas context.');

  // Setup Web Audio mixing (optional Gemini TTS WAV + gentle ambient pulse)
  let audioCtx: AudioContext | null = null;
  let audioDest: MediaStreamAudioDestinationNode | null = null;
  let voiceSource: AudioBufferSourceNode | null = null;
  const oscillators: OscillatorNode[] = [];

  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      audioCtx = new AudioCtx();
      audioDest = audioCtx.createMediaStreamDestination();

      // Gentle ambient chord pad (-26 dB)
      const masterGain = audioCtx.createGain();
      masterGain.gain.setValueAtTime(0.035, audioCtx.currentTime);
      masterGain.connect(audioDest);

      [220, 277.18, 329.63].forEach((freq) => {
        if (!audioCtx) return;
        const osc = audioCtx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
        osc.connect(masterGain);
        osc.start();
        oscillators.push(osc);
      });

      if (options.voiceOverBase64Wav) {
        options.onProgress?.(14, 'Decoding AI voice-over track...');
        const wavBlob = base64WavToBlob(options.voiceOverBase64Wav);
        const arrayBuf = await wavBlob.arrayBuffer();
        const decoded = await audioCtx.decodeAudioData(arrayBuf.slice(0));
        voiceSource = audioCtx.createBufferSource();
        voiceSource.buffer = decoded;
        const voiceGain = audioCtx.createGain();
        voiceGain.gain.setValueAtTime(0.95, audioCtx.currentTime);
        voiceSource.connect(voiceGain);
        voiceGain.connect(audioDest);
      }
    }
  } catch (err) {
    console.warn('Audio track initialization skipped, continuing video-only:', err);
  }

  const videoStream = canvas.captureStream(30);
  const combinedTracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
  if (audioDest) {
    combinedTracks.push(...audioDest.stream.getAudioTracks());
  }
  const combinedStream = new MediaStream(combinedTracks);

  const preferredMimes = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  const mimeType = preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

  const recorder = new MediaRecorder(combinedStream, {
    mimeType,
    videoBitsPerSecond: 3_200_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const primary = options.business.primaryColor || '#6D28D9';
  const secondary = options.business.secondaryColor || '#0F172A';

  const drawFrame = (elapsedSec: number) => {
    // Identify active scene & local progress
    let acc = 0;
    let sceneIdx = 0;
    for (let i = 0; i < timeline.length; i++) {
      if (elapsedSec <= acc + timeline[i].renderSec || i === timeline.length - 1) {
        sceneIdx = i;
        break;
      }
      acc += timeline[i].renderSec;
    }
    const scene = timeline[sceneIdx];
    const localSec = Math.max(0, elapsedSec - acc);
    const t = Math.min(1, localSec / Math.max(scene.renderSec, 0.1));
    const accent = scene.accentHex || primary;

    // Background gradient
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, sceneIdx % 2 === 0 ? '#0B1120' : secondary);
    bgGrad.addColorStop(1, sceneIdx % 2 === 0 ? secondary : '#0B1120');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Optional animated brand photo with Ken Burns motion
    const photo = validPhotos.length > 0 ? validPhotos[sceneIdx % validPhotos.length] : null;
    if (photo) {
      ctx.save();
      const zoom =
        scene.motionCue === 'zoom_in'
          ? 1.04 + t * 0.1
          : scene.motionCue === 'fade_rise'
            ? 1.08
            : 1.1;
      const panX =
        scene.motionCue === 'pan_left'
          ? -t * 36
          : scene.motionCue === 'pan_right'
            ? t * 36
            : 0;
      const imgRatio = photo.width / Math.max(photo.height, 1);
      const boxRatio = width / height;
      const drawW = (imgRatio > boxRatio ? height * imgRatio : width) * zoom;
      const drawH = (imgRatio > boxRatio ? height : width / imgRatio) * zoom;
      const dx = (width - drawW) / 2 + panX;
      const dy = (height - drawH) / 2;
      ctx.globalAlpha = 0.44;
      ctx.drawImage(photo, dx, dy, drawW, drawH);
      ctx.restore();
    }

    // Editorial dark vignette & accent orb
    const orb = ctx.createRadialGradient(
      width * (0.2 + t * 0.6),
      height * 0.22,
      20,
      width * (0.2 + t * 0.6),
      height * 0.22,
      width * 0.65,
    );
    orb.addColorStop(0, `${accent}55`);
    orb.addColorStop(1, 'rgba(11,17,32,0)');
    ctx.fillStyle = orb;
    ctx.fillRect(0, 0, width, height);

    const scrim = ctx.createLinearGradient(0, 0, 0, height);
    scrim.addColorStop(0, 'rgba(11,17,32,0.52)');
    scrim.addColorStop(0.5, 'rgba(11,17,32,0.28)');
    scrim.addColorStop(1, 'rgba(11,17,32,0.88)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, width, height);

    const pad = width >= 1000 ? 72 : 48;

    // Top brand header bar
    if (logoImg) {
      drawRoundedBox(ctx, pad, pad, 54, 54, 12);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.drawImage(logoImg, pad + 4, pad + 4, 46, 46);
    } else {
      drawRoundedBox(ctx, pad, pad, 54, 54, 12);
      ctx.fillStyle = primary;
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 26px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText((options.business.name || 'S').slice(0, 1).toUpperCase(), pad + 27, pad + 28);
      ctx.textAlign = 'left';
    }

    ctx.textBaseline = 'top';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 22px Inter, system-ui, sans-serif';
    ctx.fillText((options.business.name || 'Brand').slice(0, 30), pad + 68, pad + 6);
    ctx.fillStyle = 'rgba(255,255,255,0.68)';
    ctx.font = '500 15px Inter, system-ui, sans-serif';
    ctx.fillText(
      `SCENE ${sceneIdx + 1} / ${timeline.length}`,
      pad + 68,
      pad + 33,
    );

    // Kinetic headline entrance
    const ease = Math.min(1, t * 3.5);
    const slideOffset = (1 - ease) * 34;
    ctx.save();
    ctx.globalAlpha = ease;

    const headlineFont = width >= 1000 ? 58 : 52;
    ctx.font = `800 ${headlineFont}px Inter, system-ui, sans-serif`;
    ctx.fillStyle = '#FFFFFF';
    const headlineLines = wrapLines(ctx, scene.headline, width - pad * 2, 4);
    const blockHeight = headlineLines.length * (headlineFont * 1.18);
    let textY = height * 0.44 - blockHeight / 2 + slideOffset;

    // Accent indicator line
    drawRoundedBox(ctx, pad, textY - 22, 64, 6, 3);
    ctx.fillStyle = accent;
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    headlineLines.forEach((line) => {
      ctx.fillText(line, pad, textY);
      textY += headlineFont * 1.18;
    });

    // On final scene show CTA pill
    if (sceneIdx === timeline.length - 1 && options.endingCta) {
      const ctaText = `${options.endingCta.slice(0, 34)}  →`;
      ctx.font = '700 24px Inter, system-ui, sans-serif';
      const cw = ctx.measureText(ctaText).width + 52;
      drawRoundedBox(ctx, pad, textY + 28, Math.min(width - pad * 2, cw), 58, 14);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.fillStyle = '#0F172A';
      ctx.textBaseline = 'middle';
      ctx.fillText(ctaText, pad + 26, textY + 57);
      ctx.textBaseline = 'top';
    }
    ctx.restore();

    // Synchronized Subtitle Bar at bottom
    if (scene.subtitleText) {
      ctx.font = `600 ${width >= 1000 ? 24 : 22}px Inter, system-ui, sans-serif`;
      const subLines = wrapLines(ctx, scene.subtitleText, width - pad * 2 - 44, 2);
      const boxH = subLines.length * 32 + 28;
      const boxY = height - pad - boxH - 22;
      drawRoundedBox(ctx, pad, boxY, width - pad * 2, boxH, 14);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#F8FAFC';
      ctx.textAlign = 'center';
      subLines.forEach((l, idx) => {
        ctx.fillText(l, width / 2, boxY + 14 + idx * 32);
      });
      ctx.textAlign = 'left';
    }

    // Bottom progress bar
    const progressRatio = Math.min(1, elapsedSec / Math.max(totalSec, 0.1));
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(pad, height - 28, width - pad * 2, 5);
    ctx.fillStyle = accent;
    ctx.fillRect(pad, height - 28, (width - pad * 2) * progressRatio, 5);
  };

  return new Promise<RenderedVideoOutput>((resolve, reject) => {
    recorder.onerror = () => reject(new Error('Video encoder encountered a recording error.'));
    recorder.onstop = () => {
      try {
        oscillators.forEach((o) => {
          try {
            o.stop();
          } catch {
            // ignore
          }
        });
        if (voiceSource) {
          try {
            voiceSource.stop();
          } catch {
            // ignore
          }
        }
        if (audioCtx) {
          void audioCtx.close();
        }
      } catch {
        // ignore audio cleanup
      }
      const blob = new Blob(chunks, { type: mimeType });
      const objectUrl = URL.createObjectURL(blob);
      options.onProgress?.(100, 'Video ready');
      resolve({
        blob,
        objectUrl,
        mimeType,
        durationSeconds: Math.round(totalSec),
      });
    };

    options.onProgress?.(20, 'Rendering motion scenes & encoding video...');
    recorder.start(250);
    if (voiceSource) {
      try {
        voiceSource.start();
      } catch {
        // ignore
      }
    }

    const startTime = performance.now();
    const renderLoop = (now: number) => {
      const elapsedSec = (now - startTime) / 1000;
      drawFrame(elapsedSec);
      const pct = Math.min(96, Math.round(20 + (elapsedSec / totalSec) * 76));
      options.onProgress?.(pct, `Encoding scene frames (${Math.min(Math.round(elapsedSec), Math.round(totalSec))}s / ${Math.round(totalSec)}s)...`);

      if (elapsedSec < totalSec) {
        requestAnimationFrame(renderLoop);
      } else {
        options.onProgress?.(98, 'Finalizing WebM video container...');
        recorder.stop();
      }
    };

    requestAnimationFrame(renderLoop);
  });
}
