import sharp from 'sharp';

// Ancho máximo del comprobante ya comprimido. Es una foto/captura de un
// recibo, no necesita más resolución que esta para ser legible.
const MAX_WIDTH_PX = 1280;
const WEBP_QUALITY = 70;

export interface CompressedImage {
  base64: string;
  mime: string;
}

// Recomprime cualquier jpg/png/webp de entrada a webp calidad 70, achicando
// el lado ancho si excede MAX_WIDTH_PX. Reduce el peso típico de una foto
// de celular (2-6MB) a unos cuantos cientos de KB antes de guardarla como
// base64 en la DB.
export async function compressReceiptImage(buffer: Buffer): Promise<CompressedImage> {
  const compressed = await sharp(buffer)
    .rotate() // respeta el EXIF orientation antes de perderlo al reencodear
    .resize({ width: MAX_WIDTH_PX, withoutEnlargement: true })
    .webp({ quality: WEBP_QUALITY })
    .toBuffer();

  return { base64: compressed.toString('base64'), mime: 'image/webp' };
}
