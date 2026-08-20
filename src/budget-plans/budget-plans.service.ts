import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertBudgetPlanDto } from './dto/upsert-budget-plan.dto';

const MONTH_FORMAT = /^\d{4}-(0[1-9]|1[0-2])$/;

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
}
