import { Injectable, NotFoundException } from '@nestjs/common';
import { CurrencyCode } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RatesService } from '../rates/rates.service';
import { RateSnapshotData } from '../rates/interfaces/rates.interface';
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
  // Todo lo de abajo se muestra con la tasa CONGELADA de esta deuda (la de
  // creación, o la de la última corrección de monto/moneda) — nunca la
  // tasa de hoy. Igual que Transaction.rateSnapshot: si guardaste "100
  // USDT" de deuda, sigue mostrando 100 USDT sin importar cuánto se mueva
  // el paralelo después (ver DebtsService.attachProgress).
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
    // Tasa vigente AHORA, congelada junto con el monto original — igual que
    // Transaction. A partir de acá, "100 USDT" sigue siendo 100 USDT sin
    // importar cuánto suba o baje la tasa después (ver attachProgress).
    const rates = await this.ratesService.getSnapshotForTransaction();
    const totalAmount = toVES(dto.totalAmount, dto.currencyOriginal, rates);
    const minPayment = dto.minPayment != null ? toVES(dto.minPayment, dto.currencyOriginal, rates) : null;

    return this.prisma.debt.create({
      data: {
        name: dto.name,
        totalAmount,
        totalAmountOriginal: dto.totalAmount,
        currencyOriginal: dto.currencyOriginal,
        minPayment,
        minPaymentOriginal: dto.minPayment ?? null,
        rateSnapshot: JSON.stringify(rates),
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
      // Mismo criterio que TransactionsService.findAll: date desc, y
      // createdAt desc como desempate para fechas iguales.
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 50,
    });

    return { ...progress, payments };
  }

  async update(id: string, dto: UpdateDebtDto) {
    const existing = await this.prisma.debt.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Deuda ${id} no encontrada`);
    }

    // totalAmount/minPayment (y su rateSnapshot) solo se reconvierten si
    // vienen en el body: reconvertir siempre usaría currencyOriginal
    // existente + monto viejo contra la tasa de HOY, moviendo el VES
    // guardado (y el monto original congelado) sin que el usuario haya
    // pedido cambiar nada. Cuando SÍ vienen, se toma la tasa de ESTE
    // momento y queda congelada de nuevo hasta la próxima corrección — el
    // mismo criterio que create(), nunca la tasa de hoy en cada lectura.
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
        totalAmountOriginal: dto.totalAmount,
        minPayment,
        minPaymentOriginal: dto.minPayment === null ? null : dto.minPayment,
        rateSnapshot: rates ? JSON.stringify(rates) : undefined,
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
  // cada una con SU PROPIA tasa congelada) + aporte real de un periodo
  // puntual (suma de pagos vinculados en ese rango, cada uno a SU propia
  // tasa histórica, igual criterio que el resto de sumas de Transaction en
  // la app).
  async getContributionSummary(from: Date, to: Date) {
    const [activeDebts, payments] = await this.prisma.$transaction([
      this.prisma.debt.findMany({ where: { isActive: true } }),
      this.prisma.transaction.findMany({
        where: { debtId: { not: null }, type: 'expense', date: { gte: from, lte: to } },
        select: { amountVES: true, rateSnapshot: true },
      }),
    ]);

    const paidByDebtId = await this.paidAmountsByDebtId(activeDebts.map((d) => d.id));

    // Cada deuda se convierte con SU PROPIA tasa congelada (rateSnapshot),
    // nunca la de HOY — mismo criterio que attachProgress. Sumar esas
    // vistas ya congeladas (en vez de sumar VES y reconvertir el total con
    // la tasa de hoy) es el mismo patrón que SummaryService.getSummary usa
    // para transacciones (historicalViews): así "94.68 USDT pendientes" no
    // flota solo porque el paralelo se mueva, ni siquiera en este agregado.
    let totalRemainingDebt = emptyAmount();
    for (const debt of activeDebts) {
      const paid = paidByDebtId.get(debt.id) ?? 0;
      const remainingVES = Math.max(debt.totalAmount - paid, 0);
      const rates = JSON.parse(debt.rateSnapshot) as RateSnapshotData;
      totalRemainingDebt = addAmounts(totalRemainingDebt, fromVESToAllViews(remainingVES, rates));
    }

    let monthContribution = emptyAmount();
    for (const p of payments) {
      monthContribution = addAmounts(monthContribution, historicalViews(p.amountVES, p.rateSnapshot));
    }

    return {
      totalRemainingDebt,
      monthContribution,
      activeDebtCount: activeDebts.length,
    };
  }

  private async attachProgress(
    debts: Array<{
      id: string;
      name: string;
      totalAmount: number;
      totalAmountOriginal: number;
      currencyOriginal: CurrencyCode;
      minPayment: number | null;
      minPaymentOriginal: number | null;
      rateSnapshot: string;
      isActive: boolean;
      createdAt: Date;
      updatedAt: Date;
    }>,
  ): Promise<DebtProgress[]> {
    if (debts.length === 0) return [];

    const paidByDebtId = await this.paidAmountsByDebtId(debts.map((d) => d.id));

    return debts.map((debt) => {
      // Tasa CONGELADA de esta deuda (creación o última corrección), nunca
      // la de hoy: reconstruye las 4 vistas de forma consistente entre sí
      // sin que "100 USDT" empiece a mostrar 97 o 105 según suba o baje el
      // paralelo. El componente currencyOriginal se pisa con el monto
      // literal que guardó el usuario, para no depender de un viaje
      // VES -> currencyOriginal -> VES que podría arrastrar ruido de punto
      // flotante.
      const rates = JSON.parse(debt.rateSnapshot) as RateSnapshotData;
      const paidVES = paidByDebtId.get(debt.id) ?? 0;
      const remainingVES = Math.max(debt.totalAmount - paidVES, 0);

      const totalAmount = {
        ...fromVESToAllViews(debt.totalAmount, rates),
        [debt.currencyOriginal]: debt.totalAmountOriginal,
      };
      const paidAmount = fromVESToAllViews(paidVES, rates);
      const remainingBalance = {
        ...fromVESToAllViews(remainingVES, rates),
        [debt.currencyOriginal]: Math.max(debt.totalAmountOriginal - paidAmount[debt.currencyOriginal], 0),
      };
      const minPayment =
        debt.minPayment != null
          ? {
              ...fromVESToAllViews(debt.minPayment, rates),
              [debt.currencyOriginal]: debt.minPaymentOriginal ?? 0,
            }
          : null;

      return {
        id: debt.id,
        name: debt.name,
        currencyOriginal: debt.currencyOriginal,
        isActive: debt.isActive,
        createdAt: debt.createdAt,
        updatedAt: debt.updatedAt,
        totalAmount,
        paidAmount,
        remainingBalance,
        percentPaid: debt.totalAmount > 0 ? Math.min((paidVES / debt.totalAmount) * 100, 100) : 0,
        minPayment,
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
