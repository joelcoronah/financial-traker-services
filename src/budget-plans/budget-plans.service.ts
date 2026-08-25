import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { BudgetGroup } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RatesService } from '../rates/rates.service';
import { toVES, fromVESToAllViews } from '../rates/rate-conversion.util';
import {
  addAmounts,
  emptyAmount,
  historicalViews,
  subtractAmounts,
  type MultiCurrencyAmount,
} from '../rates/multi-currency.util';
import { DebtsService } from '../debts/debts.service';
import { UpsertBudgetPlanDto } from './dto/upsert-budget-plan.dto';
import { UpsertCategoryAssignmentDto } from './dto/upsert-category-assignment.dto';

const MONTH_FORMAT = /^\d{4}-(0[1-9]|1[0-2])$/;

const BUDGET_GROUPS: BudgetGroup[] = ['needs', 'wants', 'savings'];

interface GroupProgress {
  amount: MultiCurrencyAmount;
  actualPct: number;
  // Objetivo en monto (no solo %): targetPct del grupo aplicado sobre el
  // ingreso YA DESCONTADO el aporte a deudas del periodo — la idea es que
  // deuda se aparta primero, y el 50/30/20 reparte lo que queda. null si
  // no hay plan guardado para el mes (no hay targetPct contra qué calcular).
  targetAmount: MultiCurrencyAmount | null;
}

export interface CategoryAssignmentProgress {
  categoryId: string;
  categoryName: string;
  budgetGroup: BudgetGroup | null;
  assigned: MultiCurrencyAmount;
  spent: MultiCurrencyAmount;
  available: MultiCurrencyAmount;
}

export interface BudgetPlanProgress {
  month: string;
  hasPlan: boolean;
  targetPct: { needs: number; wants: number; savings: number } | null;
  income: MultiCurrencyAmount;
  expense: MultiCurrencyAmount;
  groups: Record<BudgetGroup, GroupProgress>;
  unclassified: GroupProgress;

  // Deuda: ver DebtsService.getContributionSummary. totalRemainingDebt es
  // "a hoy" (todas las deudas activas); monthContribution es lo pagado
  // hacia deudas DENTRO del periodo de este `month`.
  debt: {
    totalRemainingDebt: MultiCurrencyAmount;
    monthContribution: MultiCurrencyAmount;
    activeDebtCount: number;
  };

  // Presupuesto estilo YNAB: cuánto se ha "asignado" (CategoryAssignment)
  // vs. cuánto queda sin asignar todavía. No depende de debt: es
  // Ingresos - Asignado, no importa lo que se haya pagado de deuda (ver
  // comentario largo en getProgress sobre por qué NO se resta debt acá).
  assignment: {
    totalAssigned: MultiCurrencyAmount;
    readyToAssign: MultiCurrencyAmount;
    availableToSpend: MultiCurrencyAmount; // income - expense (caja disponible, no por sobres)
    byCategory: CategoryAssignmentProgress[];
  };

  // Acumulado histórico de ahorro (categorías budgetGroup: savings) hasta
  // el último día ANTES de que empiece este `month`. Ver
  // getSavingsAccumulated para el detalle de qué cuenta como "ahorro".
  savingsAccumulated: MultiCurrencyAmount;
}

@Injectable()
export class BudgetPlansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ratesService: RatesService,
    private readonly debtsService: DebtsService,
  ) {}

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

    const [plan, transactions, categories, assignments, debt, savingsAccumulated] = await Promise.all([
      this.prisma.budgetPlan.findUnique({ where: { month } }),
      this.prisma.transaction.findMany({
        where: { date: { gte: from, lte: to } },
        select: { type: true, categoryId: true, amountVES: true, rateSnapshot: true },
      }),
      // Solo categorías de gasto: el plan 50/30/20 y las asignaciones se
      // miden contra gastos (ver comentario en schema.prisma sobre Category).
      this.prisma.category.findMany({
        where: { type: 'expense' },
        select: { id: true, name: true, budgetGroup: true },
      }),
      this.prisma.categoryAssignment.findMany({ where: { month } }),
      this.debtsService.getContributionSummary(from, to),
      this.getSavingsAccumulated(from),
    ]);

    // Match por id (congelado en la transacción al crear/editar, ver
    // TransactionsService.resolveCategoryId), no por nombre: así una
    // categoría renombrada después sigue agrupando bien a las transacciones
    // viejas que la usaron. categoryId es null en filas sin match (texto
    // libre que nunca correspondió a una Category, o categoría borrada) y
    // esas caen en "unclassified".
    const categoryById = new Map(categories.map((c) => [c.id, c]));

    let income = emptyAmount();
    let expense = emptyAmount();
    const amountByGroup: Record<BudgetGroup, MultiCurrencyAmount> = {
      needs: emptyAmount(),
      wants: emptyAmount(),
      savings: emptyAmount(),
    };
    let unclassified = emptyAmount();
    const spentByCategoryId = new Map<string, MultiCurrencyAmount>();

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
      const category = t.categoryId ? categoryById.get(t.categoryId) : null;
      if (category?.budgetGroup) {
        amountByGroup[category.budgetGroup] = addAmounts(amountByGroup[category.budgetGroup], views);
      } else if (!category) {
        unclassified = addAmounts(unclassified, views);
      }
      if (t.categoryId) {
        const prev = spentByCategoryId.get(t.categoryId) ?? emptyAmount();
        spentByCategoryId.set(t.categoryId, addAmounts(prev, views));
      }
    }

    // Sin ingresos ese mes, "% del ingreso" no tiene denominador válido: se
    // reporta 0 en vez de Infinity/NaN.
    const pctOfIncome = (amountVES: number) => (income.VES > 0 ? (amountVES / income.VES) * 100 : 0);

    // Base del 50/30/20: ingreso menos lo que ya se apartó para deuda. La
    // idea (ver ejemplo de diseño): primero deuda, después se reparte el
    // resto entre needs/wants/savings.
    const budgetableIncome = subtractAmounts(income, debt.monthContribution);
    const pctByGroup: Record<BudgetGroup, number> | null = plan
      ? { needs: plan.needsPct, wants: plan.wantsPct, savings: plan.savingsPct }
      : null;
    const toGroupProgress = (group: BudgetGroup, amount: MultiCurrencyAmount): GroupProgress => ({
      amount,
      actualPct: pctOfIncome(amount.VES),
      targetAmount: pctByGroup ? scaleAmount(budgetableIncome, pctByGroup[group] / 100) : null,
    });

    const groups = Object.fromEntries(
      BUDGET_GROUPS.map((g) => [g, toGroupProgress(g, amountByGroup[g])]),
    ) as Record<BudgetGroup, GroupProgress>;

    // Asignaciones (sobres por categoría, ver CategoryAssignment). El monto
    // ya está en VES (se convirtió al guardar, ver upsertAssignment); acá
    // se pasa a las 4 vistas con la tasa de HOY, porque es una meta vigente
    // ahora, no un hecho histórico con su propio snapshot.
    const currentRates = await this.ratesService.getSnapshotForTransaction();
    const assignmentByCategoryId = new Map(assignments.map((a) => [a.categoryId, a.amount]));

    let totalAssignedVES = 0;
    const byCategory: CategoryAssignmentProgress[] = assignments.map((a) => {
      const category = categoryById.get(a.categoryId);
      totalAssignedVES += a.amount;
      const spent = spentByCategoryId.get(a.categoryId) ?? emptyAmount();
      return {
        categoryId: a.categoryId,
        categoryName: category?.name ?? '(categoría eliminada)',
        budgetGroup: category?.budgetGroup ?? null,
        assigned: fromVESToAllViews(a.amount, currentRates),
        spent,
        available: fromVESToAllViews(a.amount - spent.VES, currentRates),
      };
    });
    // Categorías con gasto real pero sin sobre asignado este mes: se
    // incluyen igual (assigned en 0) para que "Actual" del presupuesto no
    // esconda gasto sin presupuestar.
    for (const [categoryId, spent] of spentByCategoryId) {
      if (assignmentByCategoryId.has(categoryId)) continue;
      const category = categoryById.get(categoryId);
      byCategory.push({
        categoryId,
        categoryName: category?.name ?? '(categoría eliminada)',
        budgetGroup: category?.budgetGroup ?? null,
        assigned: emptyAmount(),
        spent,
        available: fromVESToAllViews(-spent.VES, currentRates),
      });
    }

    const totalAssigned = fromVESToAllViews(totalAssignedVES, currentRates);

    return {
      month,
      hasPlan: plan !== null,
      targetPct: plan ? { needs: plan.needsPct, wants: plan.wantsPct, savings: plan.savingsPct } : null,
      income,
      expense,
      groups,
      unclassified: {
        amount: unclassified,
        actualPct: pctOfIncome(unclassified.VES),
        targetAmount: null,
      },
      debt,
      assignment: {
        totalAssigned,
        // Pendiente por asignar = Ingresos - Asignado. Deliberadamente NO
        // se resta el aporte a deudas acá: ese aporte ya salió como gasto
        // real (cuenta en `expense`), así que restarlo de nuevo acá
        // duplicaría el descuento. "Aporte a deudas" se muestra aparte,
        // como dato informativo de cuánto de lo gastado fue a deuda.
        readyToAssign: subtractAmounts(income, totalAssigned),
        availableToSpend: subtractAmounts(income, expense),
        byCategory: byCategory.sort((a, b) => b.assigned.VES - a.assigned.VES),
      },
      savingsAccumulated,
    };
  }

  // Sobres del mes: listado simple (sin cruzar con gasto real; para eso
  // está getProgress).
  async listAssignments(month: string) {
    if (!MONTH_FORMAT.test(month)) {
      throw new BadRequestException('month inválido, formato esperado yyyy-MM');
    }
    return this.prisma.categoryAssignment.findMany({ where: { month }, orderBy: { createdAt: 'asc' } });
  }

  async upsertAssignment(month: string, categoryId: string, dto: UpsertCategoryAssignmentDto) {
    if (!MONTH_FORMAT.test(month)) {
      throw new BadRequestException('month inválido, formato esperado yyyy-MM');
    }
    const category = await this.prisma.category.findUnique({ where: { id: categoryId } });
    if (!category) {
      throw new NotFoundException(`Categoría ${categoryId} no encontrada`);
    }
    if (category.type !== 'expense') {
      throw new BadRequestException('Solo se puede asignar presupuesto a categorías de gasto');
    }

    const rates = await this.ratesService.getSnapshotForTransaction();
    const amount = toVES(dto.amount, dto.currencyOriginal, rates);

    return this.prisma.categoryAssignment.upsert({
      where: { month_categoryId: { month, categoryId } },
      create: { month, categoryId, amount },
      update: { amount },
    });
  }

  async removeAssignment(month: string, categoryId: string): Promise<void> {
    const existing = await this.prisma.categoryAssignment.findUnique({
      where: { month_categoryId: { month, categoryId } },
    });
    if (!existing) {
      throw new NotFoundException('No hay presupuesto asignado a esa categoría en ese mes');
    }
    await this.prisma.categoryAssignment.delete({ where: { month_categoryId: { month, categoryId } } });
  }

  // Acumulado histórico de ahorro: suma de TODAS las transacciones de gasto
  // en categorías budgetGroup: 'savings', desde siempre hasta el día ANTES
  // de que empiece `monthStart`. Se interpreta cada transacción de esas
  // categorías como "plata que se movió a ahorro/inversión" — no hay hoy un
  // modelo de retiros de ahorro, así que este acumulado solo crece (ver
  // aviso en el prompt de frontend sobre esta limitación).
  private async getSavingsAccumulated(monthStart: Date): Promise<MultiCurrencyAmount> {
    const savingsCategories = await this.prisma.category.findMany({
      where: { type: 'expense', budgetGroup: 'savings' },
      select: { id: true },
    });
    if (savingsCategories.length === 0) return emptyAmount();

    const result = await this.prisma.transaction.aggregate({
      where: {
        type: 'expense',
        categoryId: { in: savingsCategories.map((c) => c.id) },
        date: { lt: monthStart },
      },
      _sum: { amountVES: true },
    });

    const currentRates = await this.ratesService.getSnapshotForTransaction();
    return fromVESToAllViews(result._sum.amountVES ?? 0, currentRates);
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

function scaleAmount(amount: MultiCurrencyAmount, factor: number): MultiCurrencyAmount {
  return {
    VES: amount.VES * factor,
    USD: amount.USD * factor,
    EUR: amount.EUR * factor,
    USDT: amount.USDT * factor,
  };
}
