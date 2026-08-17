import { CurrencyCode } from '@prisma/client';
import { RateSnapshotData } from './interfaces/rates.interface';

// Convierte un monto en `currency` a VES usando un set de tasas dado.
// Se usa tanto al crear una transacción (con el rateSnapshot congelado)
// como en el resumen (con las tasas actuales, para la "foto de hoy").
export function toVES(amount: number, currency: CurrencyCode, rates: RateSnapshotData): number {
  switch (currency) {
    case 'VES':
      return amount;
    case 'USD':
      return amount * rates.usdBcv;
    case 'EUR':
      return amount * rates.eurBcv;
    case 'USDT':
      return amount * rates.usdt;
  }
}

// Convierte un monto ya expresado en VES hacia cualquiera de las 4 vistas.
export function fromVESToAllViews(
  amountVES: number,
  rates: RateSnapshotData,
): { VES: number; USD: number; EUR: number; USDT: number } {
  return {
    VES: amountVES,
    USD: rates.usdBcv ? amountVES / rates.usdBcv : 0,
    EUR: rates.eurBcv ? amountVES / rates.eurBcv : 0,
    USDT: rates.usdt ? amountVES / rates.usdt : 0,
  };
}
