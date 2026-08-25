import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import configuration from './config/configuration';
import { PrismaModule } from './prisma/prisma.module';
import { RatesModule } from './rates/rates.module';
import { TransactionsModule } from './transactions/transactions.module';
import { SummaryModule } from './summary/summary.module';
import { CategoriesModule } from './categories/categories.module';
import { BudgetPlansModule } from './budget-plans/budget-plans.module';
import { DebtsModule } from './debts/debts.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
    }),
    ScheduleModule.forRoot(),
    // Los comprobantes ya no se sirven desde disco (/uploads): se guardan
    // comprimidos como base64 en la DB y se sirven vía
    // GET /transactions/:id/receipt (ver TransactionsModule).
    PrismaModule,
    RatesModule,
    TransactionsModule,
    SummaryModule,
    CategoriesModule,
    BudgetPlansModule,
    DebtsModule,
  ],
})
export class AppModule {}
