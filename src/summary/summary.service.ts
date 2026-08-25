import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RatesService } from '../rates/rates.service';
import {
  addAmounts as add,
  emptyAmount,
  historicalViews,
  subtractAmounts as subtract,
  type MultiCurrencyAmount,
} from '../rates/multi-currency.util';
import { BudgetPlansService } from '../budget-plans/budget-plans.service';
import { QuerySummaryDto } from './dto/query-summary.dto';

export type { MultiCurrencyAmount };

@Injectable()
export class SummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ratesService: RatesService,
    private readonly budgetPlansService: BudgetPlansService,
  ) {}

  async getSummary(query: QuerySummaryDto) {
    const { from, to } = this.resolvePeriod(query);

    const transactions = await this.prisma.transaction.findMany({
      where: { date: { gte: from, lte: to } },
      orderBy: { date: 'asc' },
    });

    let income = emptyAmount();
    let expense = emptyAmount();
    const byCategoryMap = new Map<string, MultiCurrencyAmount>();

    for (const tx of transactions) {
      // Tasa histórica de ESA transacción (congelada en rateSnapshot al
      // crearla), no la de hoy: así "$X gastado este mes" refleja lo que
      // realmente costó cada compra en dólares/USDT cuando pasó, en vez de
      // revalorizar todo el acumulado de bolívares a la tasa de hoy (que en
      // un país con devaluación rápida puede diferir bastante).
      const views = historicalViews(tx.amountVES, tx.rateSnapshot);

      if (tx.type === 'income') {
        income = add(income, views);
      } else {
        expense = add(expense, views);
      }

      // Neto por categoría: ingresos suman, gastos restan. Si una misma
      // categoría se usa tanto para ingresos como gastos, el número refleja
      // el efecto neto de esa categoría en el periodo.
      const prev = byCategoryMap.get(tx.category) ?? emptyAmount();
      const signedViews = tx.type === 'income' ? views : { VES: -views.VES, USD: -views.USD, EUR: -views.EUR, USDT: -views.USDT };
      byCategoryMap.set(tx.category, add(prev, signedViews));
    }

    const balance = subtract(income, expense);

    const byCategory = Array.from(byCategoryMap.entries())
      .map(([category, amounts]) => ({ category, ...amounts }))
      .sort((a, b) => b.VES - a.VES);

    // Tasas de HOY, solo de referencia — ya no son las que se usaron para
    // convertir totals/byCategory (cada transacción usó la suya propia,
    // congelada). Útil para mostrar "así está la tasa ahora mismo" junto al
    // resumen, sin que el consumidor confunda esto con "la tasa del cálculo".
    const currentRates = await this.ratesService.getSnapshotForTransaction();

    // Deuda / sobres asignados / ahorro acumulado: mismo cálculo que la
    // página de plan (ver BudgetPlansService.getProgress), para que estas
    // tarjetas se vean iguales en el dashboard y en /budget-plans. Se pide
    // por el mes calendario en el que cae `to` — si el summary usa un rango
    // custom que no es "el mes actual completo", este bloque igual describe
    // ESE mes calendario (no el rango exacto de from/to).
    const planningMonth = `${to.getFullYear()}-${String(to.getMonth() + 1).padStart(2, '0')}`;
    const { debt, assignment, savingsAccumulated } = await this.budgetPlansService.getProgress(planningMonth);

    return {
      period: { from: from.toISOString(), to: to.toISOString() },
      totals: { income, expense, balance },
      byCategory,
      currentRates: {
        usdBcv: currentRates.usdBcv,
        eurBcv: currentRates.eurBcv,
        usdt: currentRates.usdt,
        date: currentRates.date,
      },
      debt,
      assignment,
      savingsAccumulated,
    };
  }

  // Por defecto: mes calendario actual (del día 1 al último día del mes,
  // en horario local del server).
  private resolvePeriod(query: QuerySummaryDto): { from: Date; to: Date } {
    if (query.from || query.to) {
      const now = new Date();
      const from = query.from ? new Date(query.from) : new Date(now.getFullYear(), now.getMonth(), 1);
      const to = query.to ? new Date(query.to) : now;
      return { from, to };
    }

    const now = new Date();
    const from = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const to = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    return { from, to };
  }
}
