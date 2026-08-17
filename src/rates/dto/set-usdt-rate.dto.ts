import { IsNumber, IsPositive } from 'class-validator';

export class SetUsdtRateDto {
  @IsNumber()
  @IsPositive()
  rate: number;
}
