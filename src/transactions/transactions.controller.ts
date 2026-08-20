import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { TransactionsService } from './transactions.service';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import { QueryTransactionsDto } from './dto/query-transactions.dto';
import { receiptUploadOptions } from './multer.config';

@Controller('transactions')
export class TransactionsController {
  constructor(private readonly transactionsService: TransactionsService) {}

  @Post()
  create(@Body() dto: CreateTransactionDto) {
    return this.transactionsService.create(dto);
  }

  // multipart/form-data: campo de archivo "file" + los mismos campos de
  // CreateTransactionDto como texto. La imagen se comprime (webp) y se
  // guarda como base64 en la fila de la transacción (no toca disco).
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', receiptUploadOptions))
  createWithReceipt(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: CreateTransactionDto,
  ) {
    return this.transactionsService.create(dto, file);
  }

  @Get()
  findAll(@Query() query: QueryTransactionsDto) {
    return this.transactionsService.findAll(query);
  }

  // Sirve el comprobante embebido en la DB. Declarada antes de ':id' por
  // claridad, aunque no colisionan (':id' solo matchea un segmento).
  @Get(':id/receipt')
  async getReceipt(@Param('id') id: string): Promise<StreamableFile> {
    const { buffer, mime } = await this.transactionsService.getReceipt(id);
    return new StreamableFile(buffer, { type: mime });
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.transactionsService.findOne(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateTransactionDto) {
    return this.transactionsService.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.transactionsService.remove(id);
  }
}
