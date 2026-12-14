import mammoth from 'mammoth';
import { extractText } from 'unpdf';

export interface DocumentExtractionResult {
  extractedText: string;
  characterCount: number;
  pageCount?: number;
  method: 'unpdf' | 'mammoth' | 'utf8_text' | 'unsupported';
  truncated: boolean;
}

const MAX_EXTRACTED_CHARS = 12_000;

function normalizeExtractedText(raw: string): { text: string; truncated: boolean } {
  const cleaned = raw
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (cleaned.length > MAX_EXTRACTED_CHARS) {
    return { text: cleaned.slice(0, MAX_EXTRACTED_CHARS), truncated: true };
  }
  return { text: cleaned, truncated: false };
}

export async function extractDocumentText(params: {
  buffer: Buffer;
  mimeType: string;
  extension: string;
}): Promise<DocumentExtractionResult> {
  const { buffer, mimeType, extension } = params;
  const lowerExt = extension.toLowerCase();
  const lowerMime = mimeType.toLowerCase();

  if (lowerMime === 'application/pdf' || lowerExt === '.pdf') {
    const uint8 = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const result = await extractText(uint8, { mergePages: true });
    const rawText = Array.isArray(result.text) ? result.text.join('\n\n') : String(result.text || '');
    const { text, truncated } = normalizeExtractedText(rawText);
    return {
      extractedText: text,
      characterCount: text.length,
      pageCount: typeof result.totalPages === 'number' ? result.totalPages : undefined,
      method: 'unpdf',
      truncated,
    };
  }

  if (
    lowerMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lowerExt === '.docx'
  ) {
    const result = await mammoth.extractRawText({ buffer });
    const { text, truncated } = normalizeExtractedText(result.value || '');
    return {
      extractedText: text,
      characterCount: text.length,
      method: 'mammoth',
      truncated,
    };
  }

  if (
    lowerMime === 'text/plain' ||
    lowerMime === 'text/vtt' ||
    lowerMime === 'application/x-subrip' ||
    lowerExt === '.txt' ||
    lowerExt === '.srt' ||
    lowerExt === '.vtt'
  ) {
    const { text, truncated } = normalizeExtractedText(buffer.toString('utf8'));
    return {
      extractedText: text,
      characterCount: text.length,
      method: 'utf8_text',
      truncated,
    };
  }

  return {
    extractedText: '',
    characterCount: 0,
    method: 'unsupported',
    truncated: false,
  };
}
