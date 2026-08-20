import { Body, Controller, Get, NotFoundException, Param, Put } from '@nestjs/common';
import { BudgetPlansService } from './budget-plans.service';
import { UpsertBudgetPlanDto } from './dto/upsert-budget-plan.dto';

@Controller('budget-plans')
export class BudgetPlansController {
  constructor(private readonly budgetPlansService: BudgetPlansService) {}

  @Get(':month')
  async findByMonth(@Param('month') month: string) {
    const plan = await this.budgetPlansService.findByMonth(month);
    if (!plan) throw new NotFoundException('No hay plan guardado para ese mes');
    return plan;
  }

  @Put(':month')
  upsert(@Param('month') month: string, @Body() dto: UpsertBudgetPlanDto) {
    return this.budgetPlansService.upsert(month, dto);
  }
}
