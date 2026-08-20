import { Module } from '@nestjs/common';
import { BudgetPlansController } from './budget-plans.controller';
import { BudgetPlansService } from './budget-plans.service';

@Module({
  controllers: [BudgetPlansController],
  providers: [BudgetPlansService],
  exports: [BudgetPlansService],
})
export class BudgetPlansModule {}
