import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RatesService } from '../rates/rates.service';
import { fromVESToAllViews } from '../rates/rate-conversion.util';
import { QuerySummaryDto } from './dto/query-summary.dto';

export interface MultiCurrencyAmount {
  VES: number;
  USD: number;
  EUR: number;
  USDT: number;
}

function emptyAmount(): MultiCurrencyAmount {
  return { VES: 0, USD: 0, EUR: 0, USDT: 0 };
}

function add(a: MultiCurrencyAmount, b: MultiCurrencyAmount): MultiCurrencyAmount {
  return { VES: a.VES + b.VES, USD: a.USD + b.USD, EUR: a.EUR + b.EUR, USDT: a.USDT + b.USDT };
}

function subtract(a: MultiCurrencyAmount, b: MultiCurrencyAmount): MultiCurrencyAmount {
  return { VES: a.VES - b.VES, USD: a.USD - b.USD, EUR: a.EUR - b.EUR, USDT: a.USDT - b.USDT };
}

@Injectable()
export class SummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ratesService: RatesService,
  ) {}

  async getSummary(query: QuerySummaryDto) {
    const { from, to } = this.resolvePeriod(query);

    // Tasas ACTUALES (no las históricas de cada transacción): el resumen es
    // una "foto de hoy" del valor de todo lo guardado en amountVES.
    const currentRates = await this.ratesService.getSnapshotForTransaction();

    const transactions = await this.prisma.transaction.findMany({
      where: { date: { gte: from, lte: to } },
      orderBy: { date: 'asc' },
    });

    let income = emptyAmount();
    let expense = emptyAmount();
    const byCategoryMap = new Map<string, MultiCurrencyAmount>();

    for (const tx of transactions) {
      const views = fromVESToAllViews(tx.amountVES, currentRates);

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

    return {
      period: { from: from.toISOString(), to: to.toISOString() },
      totals: { income, expense, balance },
      byCategory,
      ratesUsed: {
        usdBcv: currentRates.usdBcv,
        eurBcv: currentRates.eurBcv,
        usdt: currentRates.usdt,
        date: currentRates.date,
      },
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
