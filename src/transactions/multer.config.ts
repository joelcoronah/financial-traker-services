import { BadRequestException } from '@nestjs/common';
import { diskStorage } from 'multer';
import { extname } from 'path';
import { v4 as uuidv4 } from 'uuid';
import * as fs from 'fs';

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_FILE_SIZE_BYTES = 8 * 1024 * 1024; // 8MB

export function getUploadsDir(): string {
  return process.env.UPLOADS_DIR ?? 'uploads';
}

// Opciones de Multer para POST /transactions/upload:
// - guarda el archivo en disco con nombre único (uuid + extensión original)
// - valida tipo (jpg/png/webp) y tamaño máximo (8MB)
export const receiptUploadOptions = {
  storage: diskStorage({
    destination: (_req, _file, cb) => {
      const dir = getUploadsDir();
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const uniqueName = `${uuidv4()}${extname(file.originalname).toLowerCase()}`;
      cb(null, uniqueName);
    },
  }),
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
