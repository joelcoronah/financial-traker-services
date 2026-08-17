import { Controller, Get, Query } from '@nestjs/common';
import { SummaryService } from './summary.service';
import { QuerySummaryDto } from './dto/query-summary.dto';

@Controller('summary')
export class SummaryController {
  constructor(private readonly summaryService: SummaryService) {}

  @Get()
  getSummary(@Query() query: QuerySummaryDto) {
    return this.summaryService.getSummary(query);
  }
}
