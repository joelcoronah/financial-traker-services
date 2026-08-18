import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'path';
import configuration from './config/configuration';
import { PrismaModule } from './prisma/prisma.module';
import { RatesModule } from './rates/rates.module';
import { TransactionsModule } from './transactions/transactions.module';
import { SummaryModule } from './summary/summary.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
    }),
    ScheduleModule.forRoot(),
    // Sirve /uploads como archivos estáticos (ej. http://localhost:3000/uploads/<archivo>)
    ServeStaticModule.forRootAsync({
      useFactory: () => [
        {
          rootPath: join(process.cwd(), process.env.UPLOADS_DIR ?? 'uploads'),
          serveRoot: '/uploads',
        },
      ],
    }),
    PrismaModule,
    RatesModule,
    TransactionsModule,
    SummaryModule,
  ],
})
export class AppModule {}
