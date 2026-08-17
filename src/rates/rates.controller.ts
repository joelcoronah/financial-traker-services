import { Body, Controller, Get, Post } from '@nestjs/common';
import { RatesService } from './rates.service';
import { SetUsdtRateDto } from './dto/set-usdt-rate.dto';
import { TodayRates } from './interfaces/rates.interface';

@Controller('rates')
export class RatesController {
  constructor(private readonly ratesService: RatesService) {}

  @Get('today')
  getToday(): Promise<TodayRates> {
    return this.ratesService.getTodayRates();
  }

  @Post('usdt')
  setUsdt(@Body() dto: SetUsdtRateDto): Promise<TodayRates> {
    return this.ratesService.setUsdtRate(dto.rate);
  }
}
