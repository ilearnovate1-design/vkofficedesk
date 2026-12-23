import QRCode from 'qrcode';
import jsQR from 'jsqr';

export interface QrScanPayload {
  v: 1;
  t: string; // qrTokenId
  d: string; // YYYY-MM-DD
  exp: number; // epoch ms
}

export function generateRandomTokenId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return 'vkqr_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateShortCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const raw = Array.from(bytes, (b) => chars[b % chars.length]).join('');
  return `${raw.slice(0, 3)}-${raw.slice(3)}`;
}

export function encodeQrPayload(tokenId: string, date: string, expiresAtMs: number): string {
  const payload: QrScanPayload = {
    v: 1,
    t: tokenId,
    d: date,
    exp: expiresAtMs,
  };
  return JSON.stringify(payload);
}

export function parseQrPayload(raw: string): QrScanPayload | null {
  try {
    const data = JSON.parse(raw.trim()) as Partial<QrScanPayload>;
    if (
      data &&
      data.v === 1 &&
      typeof data.t === 'string' &&
      /^[a-zA-Z0-9_-]{4,128}$/.test(data.t) &&
      typeof data.d === 'string' &&
      /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(data.d) &&
      typeof data.exp === 'number' &&
      Number.isFinite(data.exp)
    ) {
      return { v: 1, t: data.t, d: data.d, exp: data.exp };
    }
    return null;
  } catch {
    return null;
  }
}

export async function renderQrDataUrl(text: string, width = 260): Promise<string> {
  return QRCode.toDataURL(text, {
    width,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#111827',
      light: '#FFFFFF',
    },
  });
}

export async function decodeQrFromImageFile(file: File): Promise<string | null> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = bitmapUrl;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not read the selected image.'));
    });

    const canvas = document.createElement('canvas');
    const maxDim = 1024;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const result = jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: 'dontInvert',
    });
    return result ? result.data : null;
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export function formatCountdown(expiresAtMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((expiresAtMs - nowMs) / 1000));
  const min = Math.floor(diffSec / 60);
  const sec = diffSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}
