// Lectura centralizada de variables de entorno.
// Cualquier valor con default aquí sigue funcionando aunque falte en .env.
export default () => ({
  port: parseInt(process.env.PORT ?? '3000', 10),
  databaseUrl: process.env.DATABASE_URL ?? 'file:./dev.db',
  uploadsDir: process.env.UPLOADS_DIR ?? 'uploads',
  corsOrigin: (process.env.CORS_ORIGIN ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  bcvApiUrl: process.env.BCV_API_URL ?? 'https://bcv-api.netlify.app/api/rates',
  ratesCacheMinutes: parseInt(process.env.RATES_CACHE_MINUTES ?? '60', 10),
  apiKey: process.env.API_KEY ?? '',
});
