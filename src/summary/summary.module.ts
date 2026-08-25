import { Module } from '@nestjs/common';
import { SummaryController } from './summary.controller';
import { SummaryService } from './summary.service';
import { RatesModule } from '../rates/rates.module';
import { BudgetPlansModule } from '../budget-plans/budget-plans.module';

@Module({
  imports: [RatesModule, BudgetPlansModule],
  controllers: [SummaryController],
  providers: [SummaryService],
})
export class SummaryModule {}
