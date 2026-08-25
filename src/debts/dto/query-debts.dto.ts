import { Type } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

export class QueryDebtsDto {
  // Sin este filtro devuelve todas (activas y archivadas). Solo se filtra
  // por isActive:true si se pasa explícitamente active=true (mismo
  // criterio que QueryCategoriesDto).
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  active?: boolean;
}
