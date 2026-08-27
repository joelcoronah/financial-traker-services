import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TransactionType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RatesService } from '../rates/rates.service';
import { toVES } from '../rates/rate-conversion.util';
import { RateSnapshotData } from '../rates/interfaces/rates.interface';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import { QueryTransactionsDto } from './dto/query-transactions.dto';
import { compressReceiptImage } from './image-compression.util';

// El comprobante (base64) nunca sale en las respuestas normales, solo su
// mime (para saber si existe) — el peso completo se sirve aparte por
// GET /transactions/:id/receipt.
const TRANSACTION_OMIT = { receiptImage: true } satisfies Prisma.TransactionOmit;
type TransactionRow = Prisma.TransactionGetPayload<{ omit: typeof TRANSACTION_OMIT }>;

// Forma "de salida" de una transacción: rateSnapshot se deserializa de
// vuelta a objeto, y receiptImageMime se traduce a una URL servible.
// categoryId (columna real, no una FK) viene tal cual está en la fila: se
// resuelve UNA vez en create/update contra la Category vigente en ese
// momento y queda congelado, igual que rateSnapshot — así sobrevive a que
// la categoría se renombre después. Si la categoría fue borrada, o el texto
// nunca matcheó ninguna Category, categoryId es null y el frontend debe
// seguir mostrando el texto de `category`.
export type TransactionResponse = Omit<TransactionRow, 'rateSnapshot' | 'receiptImageMime'> & {
  rateSnapshot: RateSnapshotData;
  receiptImageUrl: string | null;
};

@Injectable()
export class TransactionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ratesService: RatesService,
  ) {}

  async create(dto: CreateTransactionDto, file?: Express.Multer.File): Promise<TransactionResponse> {
    // Tasa vigente AHORA, congelada en el momento de creación. A partir de
    // aquí nunca se vuelve a consultar para esta transacción.
    const rateSnapshot = await this.ratesService.getSnapshotForTransaction();
    const amountVES = toVES(dto.amountOriginal, dto.currencyOriginal, rateSnapshot);

    // Comprime el comprobante a webp y lo guarda como base64 en la fila
    // (sin tocar disco). Con el volumen esperado (<=50/mes) esto es
    // más simple que mantener un volumen persistente para /uploads.
    const receipt = file ? await compressReceiptImage(file.buffer) : undefined;

    const categoryId = await this.resolveCategoryId(dto.category, dto.type);
    await this.validateDebtId(dto.debtId, dto.type);

    const created = await this.prisma.transaction.create({
      data: {
        type: dto.type,
        date: dto.date,
        amountOriginal: dto.amountOriginal,
        currencyOriginal: dto.currencyOriginal,
        rateSnapshot: JSON.stringify(rateSnapshot),
        amountVES,
        category: dto.category,
        categoryId,
        debtId: dto.debtId,
        description: dto.description,
        paymentMethod: dto.paymentMethod,
        receiptImage: receipt?.base64,
        receiptImageMime: receipt?.mime,
      },
      omit: TRANSACTION_OMIT,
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
        // Empate en `date` (mismo día) se rompe por createdAt desc, para que
        // el orden sea estable entre páginas — sin un segundo criterio,
        // Postgres no garantiza el orden entre filas con la misma fecha.
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        omit: TRANSACTION_OMIT,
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
    const found = await this.prisma.transaction.findUnique({ where: { id }, omit: TRANSACTION_OMIT });
    if (!found) {
      throw new NotFoundException(`Transacción ${id} no encontrada`);
    }
    return this.toResponse(found);
  }

  // Devuelve el comprobante original (bytes + mime) para servirlo por
  // GET /transactions/:id/receipt. Es la única consulta que sí trae
  // receiptImage — deliberadamente separada del resto para no cargar el
  // base64 completo en listados/detalle.
  async getReceipt(id: string): Promise<{ buffer: Buffer; mime: string }> {
    const found = await this.prisma.transaction.findUnique({
      where: { id },
      select: { receiptImage: true, receiptImageMime: true },
    });
    if (!found?.receiptImage || !found.receiptImageMime) {
      throw new NotFoundException(`Comprobante no encontrado para la transacción ${id}`);
    }
    return { buffer: Buffer.from(found.receiptImage, 'base64'), mime: found.receiptImageMime };
  }

  async update(id: string, dto: UpdateTransactionDto): Promise<TransactionResponse> {
    const existing = await this.prisma.transaction.findUnique({ where: { id }, omit: TRANSACTION_OMIT });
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

    // categoryId solo se recalcula si category o type cambiaron: si nada de
    // eso se tocó, el valor congelado que ya tiene la fila sigue siendo
    // correcto y no vale la pena una consulta extra.
    const categoryId =
      dto.category !== undefined || dto.type !== undefined
        ? await this.resolveCategoryId(dto.category ?? existing.category, dto.type ?? existing.type)
        : undefined;

    if (dto.debtId !== undefined) {
      await this.validateDebtId(dto.debtId, dto.type ?? existing.type);
    }

    const updated = await this.prisma.transaction.update({
      where: { id },
      data: {
        type: dto.type,
        date: dto.date,
        amountOriginal: dto.amountOriginal,
        currencyOriginal: dto.currencyOriginal,
        category: dto.category,
        categoryId,
        // dto.debtId === undefined -> no tocar (Prisma ignora `undefined`
        // en `data`); null explícito sí desvincula.
        debtId: dto.debtId,
        description: dto.description,
        paymentMethod: dto.paymentMethod,
        amountVES,
      },
      omit: TRANSACTION_OMIT,
    });

    return this.toResponse(updated);
  }

  async remove(id: string): Promise<void> {
    const existing = await this.prisma.transaction.findUnique({ where: { id }, select: { id: true } });
    if (!existing) {
      throw new NotFoundException(`Transacción ${id} no encontrada`);
    }
    await this.prisma.transaction.delete({ where: { id } });
  }

  // Best-effort: matchea contra la Category vigente HOY por (name, type) —
  // el mismo par que su @@unique — y devuelve su id, o null si no hay
  // ninguna (categoría borrada, o el texto nunca correspondió a una
  // Category real, ej. viene de DEFAULT_CATEGORIES del frontend). Se llama
  // solo en create/update; el resultado queda congelado en la fila.
  private resolveCategoryId(category: string, type: TransactionType): Promise<string | null> {
    return this.prisma.category
      .findUnique({ where: { name_type: { name: category, type } }, select: { id: true } })
      .then((c) => c?.id ?? null);
  }

  // Un pago de deuda solo tiene sentido como gasto: si debtId viene seteado
  // en una transacción de type 'income', el "aporte a deudas" del mes se
  // ensuciaría restando ingresos por error. También valida que la Deuda
  // exista (evita un debtId inventado o de una ya borrada).
  private async validateDebtId(debtId: string | null | undefined, type: TransactionType): Promise<void> {
    if (!debtId) return;
    if (type !== 'expense') {
      throw new BadRequestException('debtId solo es válido en transacciones de tipo expense');
    }
    const debt = await this.prisma.debt.findUnique({ where: { id: debtId }, select: { id: true } });
    if (!debt) {
      throw new BadRequestException(`Deuda ${debtId} no encontrada`);
    }
  }

  private toResponse(t: TransactionRow): TransactionResponse {
    const { receiptImageMime, ...rest } = t;
    return {
      ...rest,
      rateSnapshot: JSON.parse(t.rateSnapshot) as RateSnapshotData,
      receiptImageUrl: receiptImageMime ? `/transactions/${t.id}/receipt` : null,
    };
  }
}
