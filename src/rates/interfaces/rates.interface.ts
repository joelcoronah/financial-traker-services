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

// Forma exacta que se persiste dentro de Transaction.rateSnapshot (JSON).
// Es el snapshot congelado usado para calcular amountVES en el momento de
// creación de la transacción; nunca se recalcula después.
export interface RateSnapshotData {
  usdBcv: number;
  eurBcv: number;
  usdt: number;
  date: string;
}
