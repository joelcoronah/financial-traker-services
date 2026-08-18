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

  // Fuente automática de la tasa USDT paralela: promedio de los primeros N
  // anuncios NO patrocinados del P2P de Binance para el par USDT/VES.
  binanceP2pUrl:
    process.env.BINANCE_P2P_URL ?? 'https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search',
  usdtCacheMinutes: parseInt(process.env.USDT_CACHE_MINUTES ?? '30', 10),
  usdtSampleSize: parseInt(process.env.USDT_SAMPLE_SIZE ?? '10', 10),
  usdtFetchRows: parseInt(process.env.USDT_FETCH_ROWS ?? '20', 10),

  apiKey: process.env.API_KEY ?? '',
});
