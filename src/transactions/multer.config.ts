import { BadRequestException } from '@nestjs/common';
import { memoryStorage } from 'multer';

export const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// Tamaño máximo del archivo ORIGINAL subido (antes de comprimir). El
// comprobante ya comprimido/base64 que termina en la DB pesa bastante menos.
const MAX_FILE_SIZE_BYTES = 8 * 1024 * 1024; // 8MB

// Opciones de Multer para POST /transactions/upload:
// - guarda el archivo en memoria (buffer), NO en disco: se comprime
//   (ver image-compression.util.ts) y se guarda como base64 directamente
//   en la fila de la transacción (bajo volumen esperado, <=50/mes).
// - valida tipo (jpg/png/webp) y tamaño máximo (8MB) del archivo original.
export const receiptUploadOptions = {
  storage: memoryStorage(),
  fileFilter: (_req: unknown, file: Express.Multer.File, cb: (error: Error | null, accept: boolean) => void) => {
    if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
      cb(new BadRequestException('Tipo de archivo no soportado. Usa jpg, png o webp.'), false);
      return;
    }
    cb(null, true);
  },
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
  },
};
