import { PartialType } from '@nestjs/mapped-types';
import { CreateTransactionDto } from './create-transaction.dto';

// Nota: PATCH nunca toca rateSnapshot/amountVES — esos quedan congelados
// desde la creación. Si se necesita corregir montos/moneda de una
// transacción vieja, lo correcto es borrarla y crear una nueva (para que
// el snapshot sea consistente con una tasa real).
export class UpdateTransactionDto extends PartialType(CreateTransactionDto) {}
