import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';

// Guard simple por API key, pensado para cuando esta app personal pase a
// ser accesible fuera de localhost (ej. desplegada) y se quiera un mínimo
// de protección sin montar un sistema de usuarios completo.
//
// Deshabilitado por defecto: no se aplica en ningún controller/módulo de
// este proyecto. Para activarlo en una ruta:
//   1. Define API_KEY en .env
//   2. Agrega @UseGuards(ApiKeyGuard) al controller o método deseado
//      (o regístralo como guard global en main.ts con app.useGlobalGuards)
// El cliente debe enviar el header "x-api-key" con ese mismo valor.
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const expectedKey = this.config.get<string>('apiKey');

    // Si no hay API_KEY configurada, el guard no bloquea nada (modo
    // desarrollo/personal por defecto).
    if (!expectedKey) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const providedKey = request.headers['x-api-key'];

    if (providedKey !== expectedKey) {
      throw new UnauthorizedException('API key inválida o ausente');
    }

    return true;
  }
}
