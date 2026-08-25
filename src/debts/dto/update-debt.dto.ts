import { PartialType } from '@nestjs/mapped-types';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateDebtDto } from './create-debt.dto';

export class UpdateDebtDto extends PartialType(CreateDebtDto) {
  // false = archivar (deuda pagada / dejó de trackearse). No se expone en
  // create: toda deuda nueva empieza activa.
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
