// Forma de respuesta de https://bcv-api.netlify.app/api/rates
export interface BcvApiResponse {
  success: boolean;
  date: string;
  rates: {
    EUR: number;
    USD: number;
  };
  source: string;
  timestamp: string;
}

// Contrato estable de GET /rates/today. El campo `usdt` hoy se setea a
// mano (POST /rates/usdt); en el futuro puede alimentarse desde una fuente
// automática (ej. promedio Binance P2P) sin romper este contrato.
export interface TodayRates {
  usdBcv: number;
  eurBcv: number;
  usdt: number | null;
  date: string;
  updatedAt: string;
}

// Forma (parcial, solo lo que usamos) de la respuesta de la API de anuncios
// P2P de Binance: POST https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search
export interface BinanceP2PResponse {
  code: string;
  data: Array<{
    adv: {
      price: string;
      tradeType: 'BUY' | 'SELL';
    };
    // Presente (ej. 1) en anuncios pagados/fijados arriba del listado;
    // ausente/null en anuncios "orgánicos" normales. Es el criterio que
    // usamos para descartar anuncios patrocinados antes de promediar.
    privilegeType: number | null;
  }>;
}

// Forma exacta que se persiste dentro de Transaction.rateSnapshot (JSON).
// Es el snapshot congelado usado para calcular amountVES en el momento de
// creación de la transacción; nunca se recalcula después.
export interface RateSnapshotData {
  usdBcv: number;
  eurBcv: number;
  usdt: number;
  date: string;
}
