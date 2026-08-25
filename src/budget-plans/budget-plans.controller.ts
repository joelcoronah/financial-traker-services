import { Body, Controller, Delete, Get, NotFoundException, Param, Put } from '@nestjs/common';
import { BudgetPlansService } from './budget-plans.service';
import { UpsertBudgetPlanDto } from './dto/upsert-budget-plan.dto';
import { UpsertCategoryAssignmentDto } from './dto/upsert-category-assignment.dto';

@Controller('budget-plans')
export class BudgetPlansController {
  constructor(private readonly budgetPlansService: BudgetPlansService) {}

  @Get(':month')
  async findByMonth(@Param('month') month: string) {
    const plan = await this.budgetPlansService.findByMonth(month);
    if (!plan) throw new NotFoundException('No hay plan guardado para ese mes');
    return plan;
  }

  // Meta vs. real del mes, ya calculado (ver comentario en el service).
  // hasPlan indica si vale la pena mostrar targetPct o si el frontend debe
  // caer en su default 50/30/20 mientras el usuario no guarde uno. Incluye
  // además deuda, asignaciones (sobres) y ahorro acumulado — ver
  // BudgetPlanProgress en el service.
  @Get(':month/progress')
  getProgress(@Param('month') month: string) {
    return this.budgetPlansService.getProgress(month);
  }

  @Put(':month')
  upsert(@Param('month') month: string, @Body() dto: UpsertBudgetPlanDto) {
    return this.budgetPlansService.upsert(month, dto);
  }

  // Sobres de presupuesto por categoría del mes (estilo YNAB), por encima
  // del plan 50/30/20 (que sigue siendo por grupo). Ver comentario en
  // CategoryAssignment (schema.prisma).
  @Get(':month/assignments')
  listAssignments(@Param('month') month: string) {
    return this.budgetPlansService.listAssignments(month);
  }

  @Put(':month/assignments/:categoryId')
  upsertAssignment(
    @Param('month') month: string,
    @Param('categoryId') categoryId: string,
    @Body() dto: UpsertCategoryAssignmentDto,
  ) {
    return this.budgetPlansService.upsertAssignment(month, categoryId, dto);
  }

  @Delete(':month/assignments/:categoryId')
  removeAssignment(@Param('month') month: string, @Param('categoryId') categoryId: string) {
    return this.budgetPlansService.removeAssignment(month, categoryId);
  }
}
