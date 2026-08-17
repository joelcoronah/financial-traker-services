import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { ValidationPipe } from '@nestjs/common';
import * as fs from 'fs';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);

  // Asegura que la carpeta de uploads exista antes de servir/escribir en ella.
  const uploadsDir = config.get<string>('uploadsDir', 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // descarta propiedades no declaradas en los DTOs
      transform: true, // aplica @Type()/coerciones de class-transformer
      forbidNonWhitelisted: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  app.enableCors({
    origin: config.get<string[]>('corsOrigin'),
  });

  const port = config.get<number>('port', 3000);
  await app.listen(port);
  console.log(`🚀 API corriendo en http://localhost:${port}`);
}

bootstrap();
