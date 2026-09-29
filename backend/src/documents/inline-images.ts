/**
 * Helpers for media that the editor stored inline as a data URL.
 *
 * Pasting an image into BlockNote can leave the picture in the block itself
 * (`props.url = "data:image/png;base64,..."`) rather than as an uploaded file.
 * These helpers only recognise and decode such URLs; the upload and the
 * rewrite live in InlineImagesService.
 */

/**
 * `data:<mime>[;param...];base64,<payload>`. Only base64 is accepted: a
 * percent-encoded data URL is never produced for binary media, and decoding it
 * would be a second code path for nothing.
 */
const DATA_URL_PATTERN =
  /^data:([a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+)((?:;[^;,]*)*);base64,(.*)$/is;

/** Strict base64 alphabet, padding optional; Buffer.from would silently skip junk. */
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

const EXTENSIONS: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/pjpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
  'image/tiff': '.tiff',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'image/avif': '.avif',
  'image/x-icon': '.ico',
  'image/vnd.microsoft.icon': '.ico',
  'image/svg+xml': '.svg',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/ogg': '.ogv',
  'video/quicktime': '.mov',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/webm': '.weba',
  'audio/aac': '.aac',
  'audio/mp4': '.m4a',
  'audio/flac': '.flac',
  'application/pdf': '.pdf',
};

export function isDataUrl(value: unknown): value is string {
  return typeof value === 'string' && /^data:/i.test(value);
}

/**
 * Decodes a base64 data URL. Null for anything else, or for a payload that is
 * not valid base64 or decodes to nothing — the caller then leaves the block
 * alone rather than uploading garbage.
 */
export function parseDataUrl(
  url: string,
): { mimeType: string; buffer: Buffer } | null {
  if (typeof url !== 'string') return null;
  const match = DATA_URL_PATTERN.exec(url);
  if (!match) return null;

  // Browsers are known to wrap long payloads; whitespace is not data.
  const payload = match[3].replace(/\s+/g, '');
  if (!payload || !BASE64_PATTERN.test(payload) || payload.length % 4 === 1) {
    return null;
  }

  const buffer = Buffer.from(payload, 'base64');
  if (buffer.length === 0) return null;
  return { mimeType: match[1].toLowerCase(), buffer };
}

/**
 * A file extension for `mimeType`. UploadsService keeps the extension of the
 * original name, and disk mode later infers the content type from it, so it
 * has to be the right one.
 */
export function extensionFor(mimeType: string): string {
  return EXTENSIONS[mimeType.toLowerCase().trim()] ?? '.bin';
}
