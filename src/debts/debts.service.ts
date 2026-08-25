import { Injectable, NotFoundException } from '@nestjs/common';
import { CurrencyCode } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RatesService } from '../rates/rates.service';
import { toVES, fromVESToAllViews } from '../rates/rate-conversion.util';
import {
  addAmounts,
  emptyAmount,
  historicalViews,
  type MultiCurrencyAmount,
} from '../rates/multi-currency.util';
import { CreateDebtDto } from './dto/create-debt.dto';
import { UpdateDebtDto } from './dto/update-debt.dto';
import { QueryDebtsDto } from './dto/query-debts.dto';

export interface DebtProgress {
  id: string;
  name: string;
  currencyOriginal: CurrencyCode;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  // Todo lo de abajo se muestra a la tasa de HOY (no histórica): un saldo
  // pendiente es "cuánto debo ahora", no un acumulado congelado en el
  // tiempo como sí lo es amountVES de una Transaction ya ocurrida.
  totalAmount: MultiCurrencyAmount;
  paidAmount: MultiCurrencyAmount;
  remainingBalance: MultiCurrencyAmount;
  percentPaid: number;
  minPayment: MultiCurrencyAmount | null;
}

@Injectable()
export class DebtsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ratesService: RatesService,
  ) {}

  async create(dto: CreateDebtDto) {
    const rates = await this.ratesService.getSnapshotForTransaction();
    const totalAmount = toVES(dto.totalAmount, dto.currencyOriginal, rates);
    const minPayment = dto.minPayment != null ? toVES(dto.minPayment, dto.currencyOriginal, rates) : null;

    return this.prisma.debt.create({
      data: {
        name: dto.name,
        totalAmount,
        currencyOriginal: dto.currencyOriginal,
        minPayment,
      },
    });
  }

  async findAll(query: QueryDebtsDto): Promise<DebtProgress[]> {
    const debts = await this.prisma.debt.findMany({
      where: query.active === undefined ? {} : { isActive: query.active },
      orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }],
    });
    return this.attachProgress(debts);
  }

  async findOne(id: string): Promise<DebtProgress & { payments: Array<{ id: string; date: Date; amountVES: number; description: string }> }> {
    const debt = await this.prisma.debt.findUnique({ where: { id } });
    if (!debt) {
      throw new NotFoundException(`Deuda ${id} no encontrada`);
    }
    const [progress] = await this.attachProgress([debt]);

    // Últimos pagos vinculados, para que el detalle de la deuda pueda
    // mostrar un historial sin que el frontend tenga que filtrar
    // /transactions por debtId a mano.
    const payments = await this.prisma.transaction.findMany({
      where: { debtId: id, type: 'expense' },
      select: { id: true, date: true, amountVES: true, description: true },
      orderBy: { date: 'desc' },
      take: 50,
    });

    return { ...progress, payments };
  }

  async update(id: string, dto: UpdateDebtDto) {
    const existing = await this.prisma.debt.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Deuda ${id} no encontrada`);
    }

    // totalAmount/minPayment solo se reconvierten si vienen en el body:
    // reconvertir siempre usaría currencyOriginal existente + monto viejo
    // contra la tasa de HOY, moviendo el VES guardado sin que el usuario
    // haya pedido cambiar nada.
    const currency = dto.currencyOriginal ?? existing.currencyOriginal;
    const rates =
      dto.totalAmount != null || dto.minPayment != null || dto.currencyOriginal != null
        ? await this.ratesService.getSnapshotForTransaction()
        : null;

    const totalAmount =
      dto.totalAmount != null && rates ? toVES(dto.totalAmount, currency, rates) : undefined;
    const minPayment =
      dto.minPayment != null && rates
        ? toVES(dto.minPayment, currency, rates)
        : dto.minPayment === null
          ? null
          : undefined;

    return this.prisma.debt.update({
      where: { id },
      data: {
        name: dto.name,
        currencyOriginal: dto.currencyOriginal,
        totalAmount,
        minPayment,
        isActive: dto.isActive,
      },
    });
  }

  async remove(id: string): Promise<void> {
    const existing = await this.prisma.debt.findUnique({ where: { id }, select: { id: true } });
    if (!existing) {
      throw new NotFoundException(`Deuda ${id} no encontrada`);
    }
    // Transaction.debtId de los pagos vinculados queda en null (onDelete:
    // SetNull en el schema) — el historial de esas transacciones no se
    // pierde, solo deja de estar asociado a una deuda.
    await this.prisma.debt.delete({ where: { id } });
  }

  // Usado por BudgetPlansService/SummaryService para el bloque "deudas" del
  // dashboard y del plan: saldo total pendiente (todas las deudas activas,
  // a tasa de HOY) + aporte real de un periodo puntual (suma de pagos
  // vinculados en ese rango, cada uno a SU propia tasa histórica, igual
  // criterio que el resto de sumas de Transaction en la app).
  async getContributionSummary(from: Date, to: Date) {
    const [activeDebts, payments] = await this.prisma.$transaction([
      this.prisma.debt.findMany({ where: { isActive: true } }),
      this.prisma.transaction.findMany({
        where: { debtId: { not: null }, type: 'expense', date: { gte: from, lte: to } },
        select: { amountVES: true, rateSnapshot: true },
      }),
    ]);

    const paidByDebtId = await this.paidAmountsByDebtId(activeDebts.map((d) => d.id));
    const currentRates = await this.ratesService.getSnapshotForTransaction();
    let totalRemainingVES = 0;
    for (const debt of activeDebts) {
      const paid = paidByDebtId.get(debt.id) ?? 0;
      totalRemainingVES += Math.max(debt.totalAmount - paid, 0);
    }

    let monthContribution = emptyAmount();
    for (const p of payments) {
      monthContribution = addAmounts(monthContribution, historicalViews(p.amountVES, p.rateSnapshot));
    }

    return {
      totalRemainingDebt: fromVESToAllViews(totalRemainingVES, currentRates),
      monthContribution,
      activeDebtCount: activeDebts.length,
    };
  }

  private async attachProgress(
    debts: Array<{
      id: string;
      name: string;
      totalAmount: number;
      currencyOriginal: CurrencyCode;
      minPayment: number | null;
      isActive: boolean;
      createdAt: Date;
      updatedAt: Date;
    }>,
  ): Promise<DebtProgress[]> {
    if (debts.length === 0) return [];

    const paidByDebtId = await this.paidAmountsByDebtId(debts.map((d) => d.id));
    const currentRates = await this.ratesService.getSnapshotForTransaction();

    return debts.map((debt) => {
      const paidVES = paidByDebtId.get(debt.id) ?? 0;
      const remainingVES = Math.max(debt.totalAmount - paidVES, 0);
      return {
        id: debt.id,
        name: debt.name,
        currencyOriginal: debt.currencyOriginal,
        isActive: debt.isActive,
        createdAt: debt.createdAt,
        updatedAt: debt.updatedAt,
        totalAmount: fromVESToAllViews(debt.totalAmount, currentRates),
        paidAmount: fromVESToAllViews(paidVES, currentRates),
        remainingBalance: fromVESToAllViews(remainingVES, currentRates),
        percentPaid: debt.totalAmount > 0 ? Math.min((paidVES / debt.totalAmount) * 100, 100) : 0,
        minPayment: debt.minPayment != null ? fromVESToAllViews(debt.minPayment, currentRates) : null,
      };
    });
  }

  private async paidAmountsByDebtId(debtIds: string[]): Promise<Map<string, number>> {
    const sums = await this.prisma.transaction.groupBy({
      by: ['debtId'],
      where: { debtId: { in: debtIds }, type: 'expense' },
      _sum: { amountVES: true },
    });
    return new Map(sums.map((s) => [s.debtId as string, s._sum.amountVES ?? 0]));
  }
}
