import crypto from 'node:crypto';
import path from 'node:path';

export type DriveMediaCategory =
  | 'image'
  | 'document'
  | 'video'
  | 'audio'
  | 'subtitle'
  | 'archive';

export interface SizeLimitConfig {
  image: number;
  document: number;
  video: number;
  audio: number;
  subtitle: number;
  archive: number;
}

const MB = 1024 * 1024;

export function getConfiguredFileSizeLimits(): SizeLimitConfig {
  const numEnv = (key: string, fallbackMb: number) => {
    const raw = Number(process.env[key]);
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw * MB) : fallbackMb * MB;
  };
  return {
    image: numEnv('DRIVE_MAX_IMAGE_MB', 15),
    document: numEnv('DRIVE_MAX_DOCUMENT_MB', 25),
    video: numEnv('DRIVE_MAX_VIDEO_MB', 250),
    audio: numEnv('DRIVE_MAX_AUDIO_MB', 50),
    subtitle: numEnv('DRIVE_MAX_SUBTITLE_MB', 5),
    archive: numEnv('DRIVE_MAX_ARCHIVE_MB', 100),
  };
}

const BLOCKED_EXTENSIONS = new Set([
  '.exe',
  '.dll',
  '.msi',
  '.bat',
  '.cmd',
  '.sh',
  '.bash',
  '.zsh',
  '.ps1',
  '.vbs',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.php',
  '.py',
  '.rb',
  '.pl',
  '.jar',
  '.com',
  '.scr',
  '.pif',
  '.hta',
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.xml',
  '.apk',
  '.dmg',
  '.pkg',
  '.app',
]);

interface AllowedFormatSpec {
  category: DriveMediaCategory;
  extensions: string[];
  canonicalMime: string;
}

const ALLOWED_MIME_MAP: Record<string, AllowedFormatSpec> = {
  'image/png': { category: 'image', extensions: ['.png'], canonicalMime: 'image/png' },
  'image/jpeg': { category: 'image', extensions: ['.jpg', '.jpeg'], canonicalMime: 'image/jpeg' },
  'image/webp': { category: 'image', extensions: ['.webp'], canonicalMime: 'image/webp' },
  'application/pdf': { category: 'document', extensions: ['.pdf'], canonicalMime: 'application/pdf' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    category: 'document',
    extensions: ['.docx'],
    canonicalMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  'text/plain': {
    category: 'document',
    extensions: ['.txt', '.srt', '.vtt'],
    canonicalMime: 'text/plain',
  },
  'video/webm': { category: 'video', extensions: ['.webm'], canonicalMime: 'video/webm' },
  'video/mp4': { category: 'video', extensions: ['.mp4'], canonicalMime: 'video/mp4' },
  'audio/wav': { category: 'audio', extensions: ['.wav'], canonicalMime: 'audio/wav' },
  'audio/x-wav': { category: 'audio', extensions: ['.wav'], canonicalMime: 'audio/wav' },
  'audio/wave': { category: 'audio', extensions: ['.wav'], canonicalMime: 'audio/wav' },
  'audio/mpeg': { category: 'audio', extensions: ['.mp3'], canonicalMime: 'audio/mpeg' },
  'audio/mp3': { category: 'audio', extensions: ['.mp3'], canonicalMime: 'audio/mpeg' },
  'audio/webm': { category: 'audio', extensions: ['.webm', '.weba'], canonicalMime: 'audio/webm' },
  'audio/ogg': { category: 'audio', extensions: ['.ogg'], canonicalMime: 'audio/ogg' },
  'application/x-subrip': {
    category: 'subtitle',
    extensions: ['.srt'],
    canonicalMime: 'application/x-subrip',
  },
  'text/srt': { category: 'subtitle', extensions: ['.srt'], canonicalMime: 'application/x-subrip' },
  'text/vtt': { category: 'subtitle', extensions: ['.vtt'], canonicalMime: 'text/vtt' },
  'application/zip': { category: 'archive', extensions: ['.zip'], canonicalMime: 'application/zip' },
  'application/x-zip-compressed': {
    category: 'archive',
    extensions: ['.zip'],
    canonicalMime: 'application/zip',
  },
};

export interface FileValidationResult {
  valid: boolean;
  error?: string;
  sanitizedFileName: string;
  extension: string;
  canonicalMime: string;
  category?: DriveMediaCategory;
  sha256?: string;
}

export function sanitizeFileName(raw: string): string {
  const base = path.basename(String(raw || 'file')).replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '_');
  const trimmed = base.replace(/^\.+/, '').trim();
  return (trimmed || 'upload.bin').slice(0, 180);
}

function normalizeMime(rawMime: string): string {
  return String(rawMime || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

function verifyMagicBytes(buffer: Buffer, canonicalMime: string, ext: string): { ok: boolean; reason?: string } {
  if (buffer.length === 0) {
    return { ok: false, reason: 'Uploaded file is empty.' };
  }

  // Block PE/ELF/Mach-O/script binaries regardless of declared MIME
  if (
    (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) || // MZ (Windows PE .exe/.dll)
    (buffer.length >= 4 && buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) || // ELF
    (buffer.length >= 2 && buffer[0] === 0x23 && buffer[1] === 0x21) // #! shell script
  ) {
    return { ok: false, reason: 'Executable or binary script content is strictly prohibited.' };
  }

  if (canonicalMime === 'image/png') {
    const ok =
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a;
    return ok ? { ok: true } : { ok: false, reason: 'File header does not match valid PNG image bytes.' };
  }

  if (canonicalMime === 'image/jpeg') {
    const ok = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    return ok ? { ok: true } : { ok: false, reason: 'File header does not match valid JPEG image bytes.' };
  }

  if (canonicalMime === 'image/webp') {
    const ok =
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    return ok ? { ok: true } : { ok: false, reason: 'File header does not match valid WebP image bytes.' };
  }

  if (canonicalMime === 'application/pdf') {
    const head = buffer.subarray(0, Math.min(16, buffer.length)).toString('ascii');
    return head.includes('%PDF-')
      ? { ok: true }
      : { ok: false, reason: 'File header does not match valid PDF document (%PDF-).' };
  }

  if (
    canonicalMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    canonicalMime === 'application/zip'
  ) {
    const ok =
      buffer.length >= 4 &&
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b &&
      (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07);
    return ok
      ? { ok: true }
      : { ok: false, reason: `File header does not match valid ${ext.toUpperCase()} archive structure.` };
  }

  if (canonicalMime === 'video/webm' || canonicalMime === 'audio/webm') {
    const ok =
      buffer.length >= 4 &&
      buffer[0] === 0x1a &&
      buffer[1] === 0x45 &&
      buffer[2] === 0xdf &&
      buffer[3] === 0xa3;
    return ok ? { ok: true } : { ok: false, reason: 'File header does not match valid WebM/EBML media bytes.' };
  }

  if (canonicalMime === 'video/mp4') {
    const ok = buffer.length >= 8 && buffer.subarray(4, 8).toString('ascii') === 'ftyp';
    return ok ? { ok: true } : { ok: false, reason: 'File header does not match valid MP4 container bytes.' };
  }

  if (canonicalMime === 'audio/wav') {
    const ok =
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WAVE';
    return ok ? { ok: true } : { ok: false, reason: 'File header does not match valid WAV audio bytes.' };
  }

  if (canonicalMime === 'audio/mpeg') {
    const isId3 = buffer.length >= 3 && buffer.subarray(0, 3).toString('ascii') === 'ID3';
    const isSync = buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0;
    return isId3 || isSync
      ? { ok: true }
      : { ok: false, reason: 'File header does not match valid MP3 audio bytes.' };
  }

  if (canonicalMime === 'audio/ogg') {
    const ok = buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'OggS';
    return ok ? { ok: true } : { ok: false, reason: 'File header does not match valid Ogg audio bytes.' };
  }

  if (
    canonicalMime === 'text/plain' ||
    canonicalMime === 'application/x-subrip' ||
    canonicalMime === 'text/vtt'
  ) {
    // Reject NUL bytes in plain text / subtitle files
    const sample = buffer.subarray(0, Math.min(4096, buffer.length));
    if (sample.includes(0x00)) {
      return { ok: false, reason: 'Text/subtitle file contains unexpected binary NUL bytes.' };
    }
    return { ok: true };
  }

  return { ok: true };
}

export function computeSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function validateUploadMetadataAndContent(params: {
  fileName: string;
  mimeType: string;
  fileSize: number;
  buffer?: Buffer;
}): FileValidationResult {
  const sanitizedFileName = sanitizeFileName(params.fileName);
  const ext = path.extname(sanitizedFileName).toLowerCase();

  if (!ext || BLOCKED_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      error: `File type "${ext || 'unknown'}" is blocked for security reasons.`,
      sanitizedFileName,
      extension: ext,
      canonicalMime: '',
    };
  }

  // Also reject double extensions ending with dangerous suffix or containing executable mid-extensions
  const lowerName = sanitizedFileName.toLowerCase();
  for (const dangerous of ['.exe.', '.bat.', '.sh.', '.php.', '.js.', '.html.']) {
    if (lowerName.includes(dangerous)) {
      return {
        valid: false,
        error: 'Suspicious multi-extension filename rejected.',
        sanitizedFileName,
        extension: ext,
        canonicalMime: '',
      };
    }
  }

  const normalizedMime = normalizeMime(params.mimeType);
  let spec = ALLOWED_MIME_MAP[normalizedMime];

  // Fallback for browsers that label .srt / .vtt / .docx as application/octet-stream
  if (!spec && (normalizedMime === '' || normalizedMime === 'application/octet-stream')) {
    if (ext === '.srt') spec = ALLOWED_MIME_MAP['application/x-subrip'];
    else if (ext === '.vtt') spec = ALLOWED_MIME_MAP['text/vtt'];
    else if (ext === '.txt') spec = ALLOWED_MIME_MAP['text/plain'];
    else if (ext === '.docx') {
      spec = ALLOWED_MIME_MAP['application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
    } else if (ext === '.pdf') spec = ALLOWED_MIME_MAP['application/pdf'];
    else if (ext === '.webm') spec = ALLOWED_MIME_MAP['video/webm'];
    else if (ext === '.mp4') spec = ALLOWED_MIME_MAP['video/mp4'];
    else if (ext === '.wav') spec = ALLOWED_MIME_MAP['audio/wav'];
    else if (ext === '.zip') spec = ALLOWED_MIME_MAP['application/zip'];
  }

  if (!spec) {
    return {
      valid: false,
      error: `Unsupported MIME type "${normalizedMime || 'unknown'}". Allowed formats: PNG, JPEG, WebP, PDF, DOCX, TXT, WebM, MP4, WAV, MP3, OGG, SRT, VTT, ZIP.`,
      sanitizedFileName,
      extension: ext,
      canonicalMime: normalizedMime,
    };
  }

  if (!spec.extensions.includes(ext)) {
    return {
      valid: false,
      error: `File extension "${ext}" does not match MIME type "${spec.canonicalMime}".`,
      sanitizedFileName,
      extension: ext,
      canonicalMime: spec.canonicalMime,
    };
  }

  // Distinguish subtitle category when text/plain is used for .srt or .vtt
  const category: DriveMediaCategory =
    ext === '.srt' || ext === '.vtt' ? 'subtitle' : spec.category;

  const limits = getConfiguredFileSizeLimits();
  const maxBytes = limits[category];
  const actualSize = params.buffer ? params.buffer.length : params.fileSize;

  if (!Number.isFinite(actualSize) || actualSize <= 0) {
    return {
      valid: false,
      error: 'File size must be greater than 0 bytes.',
      sanitizedFileName,
      extension: ext,
      canonicalMime: spec.canonicalMime,
      category,
    };
  }

  if (actualSize > maxBytes) {
    const maxMb = Math.round(maxBytes / MB);
    return {
      valid: false,
      error: `File exceeds the ${maxMb} MB limit for ${category} uploads.`,
      sanitizedFileName,
      extension: ext,
      canonicalMime: spec.canonicalMime,
      category,
    };
  }

  if (params.buffer) {
    const magic = verifyMagicBytes(params.buffer, spec.canonicalMime, ext);
    if (!magic.ok) {
      return {
        valid: false,
        error: magic.reason || 'File content verification failed.',
        sanitizedFileName,
        extension: ext,
        canonicalMime: spec.canonicalMime,
        category,
      };
    }
  }

  return {
    valid: true,
    sanitizedFileName,
    extension: ext,
    canonicalMime: spec.canonicalMime,
    category,
    sha256: params.buffer ? computeSha256(params.buffer) : undefined,
  };
}
