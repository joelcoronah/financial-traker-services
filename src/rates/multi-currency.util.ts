import { RateSnapshotData } from './interfaces/rates.interface';
import { fromVESToAllViews } from './rate-conversion.util';

export interface MultiCurrencyAmount {
  VES: number;
  USD: number;
  EUR: number;
  USDT: number;
}

export function emptyAmount(): MultiCurrencyAmount {
  return { VES: 0, USD: 0, EUR: 0, USDT: 0 };
}

export function addAmounts(a: MultiCurrencyAmount, b: MultiCurrencyAmount): MultiCurrencyAmount {
  return { VES: a.VES + b.VES, USD: a.USD + b.USD, EUR: a.EUR + b.EUR, USDT: a.USDT + b.USDT };
}

export function subtractAmounts(a: MultiCurrencyAmount, b: MultiCurrencyAmount): MultiCurrencyAmount {
  return { VES: a.VES - b.VES, USD: a.USD - b.USD, EUR: a.EUR - b.EUR, USDT: a.USDT - b.USDT };
}

// Equivalente multi-moneda de UNA transacción, usando SU PROPIO rateSnapshot
// congelado en ese momento — nunca las tasas de hoy. Sumar muchas de estas
// (una por transacción) responde "cuánto costó esto realmente en dólares/
// USDT cuando pasó", que es distinto (y en un país con devaluación rápida,
// bastante distinto) de sumar los amountVES y convertir el total con la
// tasa de HOY, que solo diría "cuánto vale hoy ese bolívar acumulado".
export function historicalViews(amountVES: number, rateSnapshotJson: string): MultiCurrencyAmount {
  const rates = JSON.parse(rateSnapshotJson) as RateSnapshotData;
  return fromVESToAllViews(amountVES, rates);
}
