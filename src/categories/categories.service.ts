import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { QueryCategoriesDto } from './dto/query-categories.dto';

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateCategoryDto) {
    try {
      return await this.prisma.category.create({ data: dto });
    } catch (error) {
      // P2002 = violación del @@unique([name, type]).
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Ya existe una categoría con ese nombre para ese tipo');
      }
      throw error;
    }
  }

  findAll(query: QueryCategoriesDto) {
    const where: Prisma.CategoryWhereInput = {
      type: query.type,
      // Si active no viene, no se filtra por isActive: la página de
      // administración necesita ver también las archivadas.
      ...(query.active === undefined ? {} : { isActive: query.active }),
    };

    return this.prisma.category.findMany({
      where,
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    });
  }

  async findOne(id: string) {
    const found = await this.prisma.category.findUnique({ where: { id } });
    if (!found) {
      throw new NotFoundException(`Categoría ${id} no encontrada`);
    }
    return found;
  }

  async update(id: string, dto: UpdateCategoryDto) {
    await this.findOne(id);
    try {
      return await this.prisma.category.update({ where: { id }, data: dto });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Ya existe una categoría con ese nombre para ese tipo');
      }
      throw error;
    }
  }

  async remove(id: string): Promise<void> {
    await this.findOne(id);
    // No hace falta tocar Transaction: category ahí es un string libre e
    // independiente de esta tabla (ver comentario en schema.prisma).
    await this.prisma.category.delete({ where: { id } });
  }
}
