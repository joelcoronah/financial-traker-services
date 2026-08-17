import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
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
  // CreateTransactionDto como texto. Guarda la imagen en UPLOADS_DIR con
  // nombre único y crea la transacción con receiptImageUrl apuntando a ella.
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', receiptUploadOptions))
  createWithReceipt(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: CreateTransactionDto,
  ) {
    const receiptImageUrl = file ? `/uploads/${file.filename}` : undefined;
    return this.transactionsService.create(dto, receiptImageUrl);
  }

  @Get()
  findAll(@Query() query: QueryTransactionsDto) {
    return this.transactionsService.findAll(query);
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
