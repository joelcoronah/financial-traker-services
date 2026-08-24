import { BadRequestException, Injectable } from '@nestjs/common';
import { BudgetGroup } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertBudgetPlanDto } from './dto/upsert-budget-plan.dto';

const MONTH_FORMAT = /^\d{4}-(0[1-9]|1[0-2])$/;

const BUDGET_GROUPS: BudgetGroup[] = ['needs', 'wants', 'savings'];

interface GroupProgress {
  amountVES: number;
  actualPct: number;
}

export interface BudgetPlanProgress {
  month: string;
  hasPlan: boolean;
  targetPct: { needs: number; wants: number; savings: number } | null;
  incomeVES: number;
  expenseVES: number;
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
        select: { type: true, categoryId: true, amountVES: true },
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

    let incomeVES = 0;
    let expenseVES = 0;
    const amountByGroup: Record<BudgetGroup, number> = { needs: 0, wants: 0, savings: 0 };
    let unclassifiedVES = 0;

    for (const t of transactions) {
      if (t.type === 'income') {
        incomeVES += t.amountVES;
        continue;
      }
      expenseVES += t.amountVES;
      const group = t.categoryId ? groupByCategoryId.get(t.categoryId) : null;
      if (group) {
        amountByGroup[group] += t.amountVES;
      } else {
        unclassifiedVES += t.amountVES;
      }
    }

    // Sin ingresos ese mes, "% del ingreso" no tiene denominador válido: se
    // reporta 0 en vez de Infinity/NaN.
    const pctOfIncome = (amountVES: number) => (incomeVES > 0 ? (amountVES / incomeVES) * 100 : 0);
    const toGroupProgress = (amountVES: number): GroupProgress => ({ amountVES, actualPct: pctOfIncome(amountVES) });

    const groups = Object.fromEntries(
      BUDGET_GROUPS.map((g) => [g, toGroupProgress(amountByGroup[g])]),
    ) as Record<BudgetGroup, GroupProgress>;

    return {
      month,
      hasPlan: plan !== null,
      targetPct: plan ? { needs: plan.needsPct, wants: plan.wantsPct, savings: plan.savingsPct } : null,
      incomeVES,
      expenseVES,
      groups,
      unclassified: toGroupProgress(unclassifiedVES),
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
