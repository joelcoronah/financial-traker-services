import { IsOptional, IsString } from 'class-validator';

export class QuerySummaryDto {
  // ISO date strings, ej: "2026-08-01". Si se omiten, se usa el mes actual.
  @IsOptional()
  @IsString()
  from?: string;

  @IsOptional()
  @IsString()
  to?: string;
}
