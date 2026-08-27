import { Type } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, MaxLength } from 'class-validator';
import { CurrencyCode } from '@prisma/client';

export class CreateDebtDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  // Monto original de la deuda, en `currencyOriginal` (ej. 500 USD). Se
  // guarda tal cual (totalAmountOriginal) Y se convierte a VES con la tasa
  // vigente al crear (ver DebtsService) — igual que Transaction, tasa y
  // monto original quedan congelados desde ese momento. Si el usuario
  // corrige el monto después, se reconvierte con la tasa de ESE momento
  // (no la de creación), pero vuelve a quedar fijo hasta la próxima
  // corrección — nunca "flota" solo porque la tasa de hoy cambió.
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  totalAmount: number;

  @IsEnum(CurrencyCode)
  currencyOriginal: CurrencyCode;

  // Pago mínimo mensual sugerido, en la misma `currencyOriginal`. Opcional,
  // solo informativo (no afecta ningún cálculo de "aporte a deudas").
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  minPayment?: number;
}
