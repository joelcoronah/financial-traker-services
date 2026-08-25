import { Type } from 'class-transformer';
import {
  IsDate,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  MaxLength,
} from 'class-validator';
import { CurrencyCode, TransactionType } from '@prisma/client';

export class CreateTransactionDto {
  @IsEnum(TransactionType)
  type: TransactionType;

  // Fecha "real" de la transacción (puede ser distinta a createdAt).
  // Acepta ISO string, ej: "2026-08-15" o "2026-08-15T10:30:00.000Z".
  @Type(() => Date)
  @IsDate()
  date: Date;

  // @Type(() => Number) permite que este mismo DTO sirva tanto para JSON
  // (POST /transactions) como para multipart/form-data (POST /transactions/upload),
  // donde los campos llegan como strings.
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  amountOriginal: number;

  @IsEnum(CurrencyCode)
  currencyOriginal: CurrencyCode;

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  category: string;

  // Presente cuando esta transacción es un pago hacia una Deuda (ver
  // DebtsService). Solo tiene sentido con type: 'expense'; el service lo
  // valida. Opcional: la gran mayoría de transacciones no están ligadas a
  // ninguna deuda.
  @IsOptional()
  @IsString()
  debtId?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  description: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  paymentMethod?: string;
}
