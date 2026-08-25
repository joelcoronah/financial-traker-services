import { OmitType, PartialType } from '@nestjs/mapped-types';
import { IsOptional, IsString } from 'class-validator';
import { CreateTransactionDto } from './create-transaction.dto';

// Nota: PATCH nunca toca rateSnapshot/amountVES — esos quedan congelados
// desde la creación. Si se necesita corregir montos/moneda de una
// transacción vieja, lo correcto es borrarla y crear una nueva (para que
// el snapshot sea consistente con una tasa real).
//
// debtId se omite de PartialType(CreateTransactionDto) y se redeclara
// abajo: a diferencia del resto de campos (donde "omitido" = no tocar), un
// PATCH necesita poder mandar null explícito para desvincular un pago de su
// deuda sin borrar la transacción, y CreateTransactionDto.debtId no admite
// null.
export class UpdateTransactionDto extends PartialType(OmitType(CreateTransactionDto, ['debtId'] as const)) {
  @IsOptional()
  @IsString()
  debtId?: string | null;
}
