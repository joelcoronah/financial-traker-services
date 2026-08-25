import { Type } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, MaxLength } from 'class-validator';
import { CurrencyCode } from '@prisma/client';

export class CreateDebtDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  // Monto original de la deuda, en `currencyOriginal` (ej. 500 USD). Se
  // convierte a VES UNA vez con la tasa vigente al crear (ver DebtsService)
  // y esa es la unidad canónica que se guarda — igual que Transaction, pero
  // sin congelar snapshot: si el usuario corrige el monto después, se
  // reconvierte con la tasa de ESE momento (no es un histórico).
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
