import { BadGatewayException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { PrismaService } from '../prisma/prisma.service';
import { BcvApiResponse, RateSnapshotData, TodayRates } from './interfaces/rates.interface';

// Cache en memoria de lo último que sabemos de:
//  - tasas oficiales BCV (USD/EUR), refrescadas desde la API externa
//  - tasa USDT, seteada manualmente vía POST /rates/usdt
//
// Ambas piezas se combinan para responder GET /rates/today y para producir
// el rateSnapshot que se congela en cada Transaction.
interface BcvCache {
  usdBcv: number;
  eurBcv: number;
  date: string;
  source: string;
  fetchedAt: Date;
}

interface UsdtCache {
  rate: number;
  updatedAt: Date;
}

@Injectable()
export class RatesService implements OnModuleInit {
  private readonly logger = new Logger(RatesService.name);

  private bcvCache: BcvCache | null = null;
  private usdtCache: UsdtCache | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  // Al arrancar, recupera el último snapshot guardado en DB para no perder
  // el último valor de USDT (y de BCV) conocido tras un reinicio del server.
  async onModuleInit() {
    const last = await this.prisma.rateSnapshot.findFirst({
      orderBy: { fetchedAt: 'desc' },
    });

    if (last) {
      this.bcvCache = {
        usdBcv: last.usdBcv,
        eurBcv: last.eurBcv,
        date: last.date,
        source: last.source,
        fetchedAt: last.fetchedAt,
      };
      if (last.usdt !== null) {
        this.usdtCache = { rate: last.usdt, updatedAt: last.fetchedAt };
      }
    }
  }

  // GET /rates/today — contrato estable, ver interfaces/rates.interface.ts
  async getTodayRates(): Promise<TodayRates> {
    await this.ensureFreshBcvRates();

    const updatedAtCandidates = [this.bcvCache?.fetchedAt, this.usdtCache?.updatedAt].filter(
      (d): d is Date => !!d,
    );
    const updatedAt = updatedAtCandidates.length
      ? new Date(Math.max(...updatedAtCandidates.map((d) => d.getTime())))
      : new Date();

    return {
      usdBcv: this.bcvCache!.usdBcv,
      eurBcv: this.bcvCache!.eurBcv,
      usdt: this.usdtCache?.rate ?? null,
      date: this.bcvCache!.date,
      updatedAt: updatedAt.toISOString(),
    };
  }

  // POST /rates/usdt — guarda el último valor conocido de la tasa paralela.
  //
  // NOTA para el futuro: la tasa USDT no la provee el BCV (es paralela/cripto
  // y cambia varias veces al día). Hoy se setea manualmente aquí. Cuando se
  // integre una fuente automática (ej. promedio de órdenes P2P de Binance),
  // basta con reemplazar este método por un fetch periódico que llame al
  // mismo `this.persistSnapshot(...)` — el contrato de GET /rates/today no
  // cambia.
  async setUsdtRate(rate: number): Promise<TodayRates> {
    await this.ensureFreshBcvRates();

    this.usdtCache = { rate, updatedAt: new Date() };
    await this.persistSnapshot();

    return this.getTodayRates();
  }

  // Devuelve el snapshot a congelar en una transacción nueva. Lanza si
  // falta información necesaria (p.ej. USDT nunca seteado) para evitar
  // guardar una transacción con una tasa inventada.
  async getSnapshotForTransaction(): Promise<RateSnapshotData> {
    const today = await this.getTodayRates();

    if (today.usdt === null) {
      throw new BadGatewayException(
        'La tasa USDT aún no ha sido configurada. Usa POST /rates/usdt antes de crear transacciones en USDT.',
      );
    }

    return {
      usdBcv: today.usdBcv,
      eurBcv: today.eurBcv,
      usdt: today.usdt,
      date: today.date,
    };
  }

  private async ensureFreshBcvRates(): Promise<void> {
    const cacheMinutes = this.config.get<number>('ratesCacheMinutes', 60);
    const isStale =
      !this.bcvCache || Date.now() - this.bcvCache.fetchedAt.getTime() > cacheMinutes * 60_000;

    if (!isStale) {
      return;
    }

    await this.fetchAndCacheBcvRates();
  }

  private async fetchAndCacheBcvRates(): Promise<void> {
    const url = this.config.get<string>('bcvApiUrl')!;

    try {
      const { data } = await axios.get<BcvApiResponse>(url, { timeout: 10_000 });

      if (!data?.success || !data.rates?.USD || !data.rates?.EUR) {
        throw new Error('Respuesta inesperada de la API de tasas BCV');
      }

      this.bcvCache = {
        usdBcv: data.rates.USD,
        eurBcv: data.rates.EUR,
        date: data.date,
        source: data.source,
        fetchedAt: new Date(),
      };

      await this.persistSnapshot();
    } catch (error) {
      // Si ya teníamos un cache previo (aunque esté vencido), preferimos
      // seguir sirviéndolo antes que tumbar la request con un 502.
      if (this.bcvCache) {
        this.logger.warn(
          `No se pudo refrescar tasas BCV, usando último valor cacheado (${this.bcvCache.date}). ${error}`,
        );
        return;
      }

      this.logger.error(`No se pudo obtener tasas BCV y no hay cache previo: ${error}`);
      throw new BadGatewayException('No se pudo obtener las tasas del BCV y no hay datos en cache.');
    }
  }

  private async persistSnapshot(): Promise<void> {
    if (!this.bcvCache) return;

    await this.prisma.rateSnapshot.create({
      data: {
        date: this.bcvCache.date,
        usdBcv: this.bcvCache.usdBcv,
        eurBcv: this.bcvCache.eurBcv,
        usdt: this.usdtCache?.rate ?? null,
        source: this.bcvCache.source,
      },
    });
  }
}
