import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional } from 'class-validator';
import { TransactionType } from '@prisma/client';

export class QueryCategoriesDto {
  @IsOptional()
  @IsEnum(TransactionType)
  type?: TransactionType;

  // Sin este filtro devuelve todas (incluyendo archivadas), para que la
  // página de administración de categorías pueda listarlas todas. Solo
  // se filtra por isActive:true si se pasa explícitamente active=true.
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  active?: boolean;
}
