import { Type } from 'class-transformer';
import { IsEnum, IsNumber, IsPositive } from 'class-validator';
import { CurrencyCode } from '@prisma/client';

// "Sobre" asignado a una categoría para el mes de la URL (ver
// CategoryAssignment en schema.prisma). amount llega en currencyOriginal y
// se convierte a VES con la tasa vigente al guardar — no se congela
// snapshot porque, igual que Debt, esto es una meta editable, no un hecho
// histórico.
export class UpsertCategoryAssignmentDto {
  @Type(() => Number)
  @IsNumber()
  @IsPositive()
  amount: number;

  @IsEnum(CurrencyCode)
  currencyOriginal: CurrencyCode;
}
