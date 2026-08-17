import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Transaction } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RatesService } from '../rates/rates.service';
import { toVES } from '../rates/rate-conversion.util';
import { RateSnapshotData } from '../rates/interfaces/rates.interface';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import { QueryTransactionsDto } from './dto/query-transactions.dto';

// Forma "de salida" de una transacción: rateSnapshot se deserializa de
// vuelta a objeto en lugar de quedar como el string JSON crudo de la DB.
export type TransactionResponse = Omit<Transaction, 'rateSnapshot'> & {
  rateSnapshot: RateSnapshotData;
};

@Injectable()
export class TransactionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ratesService: RatesService,
  ) {}

  async create(dto: CreateTransactionDto, receiptImageUrl?: string): Promise<TransactionResponse> {
    // Tasa vigente AHORA, congelada en el momento de creación. A partir de
    // aquí nunca se vuelve a consultar para esta transacción.
    const rateSnapshot = await this.ratesService.getSnapshotForTransaction();
    const amountVES = toVES(dto.amountOriginal, dto.currencyOriginal, rateSnapshot);

    const created = await this.prisma.transaction.create({
      data: {
        type: dto.type,
        date: dto.date,
        amountOriginal: dto.amountOriginal,
        currencyOriginal: dto.currencyOriginal,
        rateSnapshot: JSON.stringify(rateSnapshot),
        amountVES,
        category: dto.category,
        description: dto.description,
        paymentMethod: dto.paymentMethod,
        receiptImageUrl,
      },
    });

    return this.toResponse(created);
  }

  async findAll(query: QueryTransactionsDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const where: Prisma.TransactionWhereInput = {
      type: query.type,
      category: query.category,
      currencyOriginal: query.currencyOriginal,
    };

    if (query.from || query.to) {
      where.date = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.transaction.findMany({
        where,
        orderBy: { date: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.transaction.count({ where }),
    ]);

    return {
      data: items.map((t) => this.toResponse(t)),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async findOne(id: string): Promise<TransactionResponse> {
    const found = await this.prisma.transaction.findUnique({ where: { id } });
    if (!found) {
      throw new NotFoundException(`Transacción ${id} no encontrada`);
    }
    return this.toResponse(found);
  }

  async update(id: string, dto: UpdateTransactionDto): Promise<TransactionResponse> {
    const existing = await this.prisma.transaction.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Transacción ${id} no encontrada`);
    }

    // rateSnapshot NUNCA se recalcula/reconsulta en un update: se mantiene
    // el snapshot original congelado en la creación. Si cambia el monto o
    // la moneda, amountVES se vuelve a derivar con ESE mismo snapshot
    // histórico (no con la tasa actual), para no distorsionar el histórico.
    const rateSnapshot: RateSnapshotData = JSON.parse(existing.rateSnapshot);

    const nextAmountOriginal = dto.amountOriginal ?? existing.amountOriginal;
    const nextCurrency = dto.currencyOriginal ?? existing.currencyOriginal;
    const amountVES = toVES(nextAmountOriginal, nextCurrency, rateSnapshot);

    const updated = await this.prisma.transaction.update({
      where: { id },
      data: {
        type: dto.type,
        date: dto.date,
        amountOriginal: dto.amountOriginal,
        currencyOriginal: dto.currencyOriginal,
        category: dto.category,
        description: dto.description,
        paymentMethod: dto.paymentMethod,
        amountVES,
      },
    });

    return this.toResponse(updated);
  }

  async remove(id: string): Promise<void> {
    const existing = await this.prisma.transaction.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Transacción ${id} no encontrada`);
    }
    await this.prisma.transaction.delete({ where: { id } });
  }

  private toResponse(t: Transaction): TransactionResponse {
    return {
      ...t,
      rateSnapshot: JSON.parse(t.rateSnapshot) as RateSnapshotData,
    };
  }
}
