import { BadRequestException, Injectable } from '@nestjs/common';
import { BudgetGroup } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { addAmounts, emptyAmount, historicalViews, type MultiCurrencyAmount } from '../rates/multi-currency.util';
import { UpsertBudgetPlanDto } from './dto/upsert-budget-plan.dto';

const MONTH_FORMAT = /^\d{4}-(0[1-9]|1[0-2])$/;

const BUDGET_GROUPS: BudgetGroup[] = ['needs', 'wants', 'savings'];

interface GroupProgress {
  amount: MultiCurrencyAmount;
  actualPct: number;
}

export interface BudgetPlanProgress {
  month: string;
  hasPlan: boolean;
  targetPct: { needs: number; wants: number; savings: number } | null;
  income: MultiCurrencyAmount;
  expense: MultiCurrencyAmount;
  groups: Record<BudgetGroup, GroupProgress>;
  unclassified: GroupProgress;
}

@Injectable()
export class BudgetPlansService {
  constructor(private readonly prisma: PrismaService) {}

  // null (no throw) si no hay plan guardado para el mes: el controller lo
  // traduce a 404. GET /budget-plans/:month es "¿existe una meta para este
  // mes?", no una búsqueda por id, así que "no encontrado" es un resultado
  // normal, no un error de la capa de servicio.
  findByMonth(month: string) {
    return this.prisma.budgetPlan.findUnique({ where: { month } });
  }

  upsert(month: string, dto: UpsertBudgetPlanDto) {
    if (!MONTH_FORMAT.test(month)) {
      throw new BadRequestException('month inválido, formato esperado yyyy-MM');
    }
    if (dto.needsPct + dto.wantsPct + dto.savingsPct !== 100) {
      throw new BadRequestException('needsPct + wantsPct + savingsPct debe sumar 100');
    }

    return this.prisma.budgetPlan.upsert({
      where: { month },
      create: { month, ...dto },
      update: { ...dto },
    });
  }

  // Plan (meta) vs. real, calculado en el backend en vez de que el frontend
  // cruce /transactions con /categories a mano. El "real" de cada grupo se
  // mide como % del INGRESO del mes (no del gasto total): eso es lo que
  // responde la regla 50/30/20 — cuánto de lo que entró se fue a cada
  // grupo — y evita que un mes con pocos gastos infle los porcentajes.
  async getProgress(month: string): Promise<BudgetPlanProgress> {
    if (!MONTH_FORMAT.test(month)) {
      throw new BadRequestException('month inválido, formato esperado yyyy-MM');
    }
    const { from, to } = this.monthToRange(month);

    const [plan, transactions, categories] = await this.prisma.$transaction([
      this.prisma.budgetPlan.findUnique({ where: { month } }),
      this.prisma.transaction.findMany({
        where: { date: { gte: from, lte: to } },
        select: { type: true, categoryId: true, amountVES: true, rateSnapshot: true },
      }),
      // Solo categorías de gasto: el plan 50/30/20 se mide contra gastos
      // (ver comentario en schema.prisma sobre Category).
      this.prisma.category.findMany({ where: { type: 'expense' }, select: { id: true, budgetGroup: true } }),
    ]);

    // Match por id (congelado en la transacción al crear/editar, ver
    // TransactionsService.resolveCategoryId), no por nombre: así una
    // categoría renombrada después sigue agrupando bien a las transacciones
    // viejas que la usaron. categoryId es null en filas sin match (texto
    // libre que nunca correspondió a una Category, o categoría borrada) y
    // esas caen en "unclassified".
    const groupByCategoryId = new Map(categories.map((c) => [c.id, c.budgetGroup]));

    let income = emptyAmount();
    let expense = emptyAmount();
    const amountByGroup: Record<BudgetGroup, MultiCurrencyAmount> = {
      needs: emptyAmount(),
      wants: emptyAmount(),
      savings: emptyAmount(),
    };
    let unclassified = emptyAmount();

    for (const t of transactions) {
      // Tasa histórica de ESA transacción, no la de hoy — mismo motivo que
      // en SummaryService: sumar equivalentes ya convertidos individualmente
      // refleja lo que de verdad entró/salió en dólares/USDT, en vez de
      // revalorizar el acumulado en VES a la tasa de hoy.
      const views = historicalViews(t.amountVES, t.rateSnapshot);

      if (t.type === 'income') {
        income = addAmounts(income, views);
        continue;
      }
      expense = addAmounts(expense, views);
      const group = t.categoryId ? groupByCategoryId.get(t.categoryId) : null;
      if (group) {
        amountByGroup[group] = addAmounts(amountByGroup[group], views);
      } else {
        unclassified = addAmounts(unclassified, views);
      }
    }

    // Sin ingresos ese mes, "% del ingreso" no tiene denominador válido: se
    // reporta 0 en vez de Infinity/NaN.
    const pctOfIncome = (amountVES: number) => (income.VES > 0 ? (amountVES / income.VES) * 100 : 0);
    const toGroupProgress = (amount: MultiCurrencyAmount): GroupProgress => ({
      amount,
      actualPct: pctOfIncome(amount.VES),
    });

    const groups = Object.fromEntries(
      BUDGET_GROUPS.map((g) => [g, toGroupProgress(amountByGroup[g])]),
    ) as Record<BudgetGroup, GroupProgress>;

    return {
      month,
      hasPlan: plan !== null,
      targetPct: plan ? { needs: plan.needsPct, wants: plan.wantsPct, savings: plan.savingsPct } : null,
      income,
      expense,
      groups,
      unclassified: toGroupProgress(unclassified),
    };
  }

  // "yyyy-MM" -> rango del mes calendario completo, en horario local del
  // server (mismo criterio que SummaryService.resolvePeriod).
  private monthToRange(month: string): { from: Date; to: Date } {
    const [yearStr, monthStr] = month.split('-');
    const year = Number(yearStr);
    const monthIndex = Number(monthStr) - 1;
    const from = new Date(year, monthIndex, 1, 0, 0, 0, 0);
    const to = new Date(year, monthIndex + 1, 0, 23, 59, 59, 999);
    return { from, to };
  }
}
