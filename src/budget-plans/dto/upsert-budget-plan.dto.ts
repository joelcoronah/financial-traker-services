import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

export class UpsertBudgetPlanDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  needsPct: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  wantsPct: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  savingsPct: number;
}
