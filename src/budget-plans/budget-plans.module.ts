import { Module } from '@nestjs/common';
import { RatesModule } from '../rates/rates.module';
import { DebtsModule } from '../debts/debts.module';
import { BudgetPlansController } from './budget-plans.controller';
import { BudgetPlansService } from './budget-plans.service';

@Module({
  imports: [RatesModule, DebtsModule],
  controllers: [BudgetPlansController],
  providers: [BudgetPlansService],
  exports: [BudgetPlansService],
})
export class BudgetPlansModule {}
