import { BadGatewayException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import axios from 'axios';
import { PrismaService } from '../prisma/prisma.service';
import {
  BcvApiResponse,
  BinanceP2PResponse,
  RateSnapshotData,
  TodayRates,
} from './interfaces/rates.interface';

// Cache en memoria de lo último que sabemos de:
//  - tasas oficiales BCV (USD/EUR), refrescadas desde la API externa
//  - tasa USDT paralela, refrescada automáticamente desde el P2P de Binance
//    (con POST /rates/usdt disponible como override manual, ej. si Binance
//    no es alcanzable o se quiere forzar un valor puntual)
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
  source: 'binance_p2p' | 'manual';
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
        this.usdtCache = { rate: last.usdt, updatedAt: last.fetchedAt, source: 'manual' };
      }
    }
  }

  // Refresco periódico en background, independiente de que llegue tráfico.
  // Así GET /rates/today casi siempre sirve desde cache ya tibio, y la tasa
  // USDT (que cambia varias veces al día) no depende de que alguien haga
  // una request justo cuando el cache está vencido. Los fallos se loguean
  // y no tumban el proceso (ver catch en cada fetch*).
  @Cron(CronExpression.EVERY_30_MINUTES)
  async scheduledRefresh(): Promise<void> {
    await this.ensureFreshBcvRates();
    await this.ensureFreshUsdtRate();
  }

  // GET /rates/today — contrato estable, ver interfaces/rates.interface.ts
  async getTodayRates(): Promise<TodayRates> {
    await this.ensureFreshBcvRates();
    await this.ensureFreshUsdtRate();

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

  // POST /rates/usdt — override manual de la tasa paralela.
  //
  // Por defecto GET /rates/today ya la refresca solo (ver
  // ensureFreshUsdtRate / fetchAndCacheUsdtRate: promedio de los primeros N
  // anuncios NO patrocinados del P2P de Binance, USDT/VES). Este endpoint
  // queda como override manual para forzar un valor puntual (ej. si Binance
  // no es alcanzable, o querés fijar un número vos mismo). El valor manual
  // dura hasta el próximo refresh automático (USDT_CACHE_MINUTES).
  async setUsdtRate(rate: number): Promise<TodayRates> {
    await this.ensureFreshBcvRates();

    this.usdtCache = { rate, updatedAt: new Date(), source: 'manual' };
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

  private async ensureFreshUsdtRate(): Promise<void> {
    const cacheMinutes = this.config.get<number>('usdtCacheMinutes', 30);
    const isStale =
      !this.usdtCache || Date.now() - this.usdtCache.updatedAt.getTime() > cacheMinutes * 60_000;

    if (!isStale) {
      return;
    }

    await this.fetchAndCacheUsdtRate();
  }

  // Fuente automática de la tasa USDT paralela: promedio de los primeros
  // N anuncios NO patrocinados del P2P de Binance para USDT/VES.
  //
  // Pedimos tradeType "BUY" (nosotros comprando USDT), que devuelve los
  // anuncios de gente VENDIENDO USDT ordenados de menor a mayor precio —
  // ese precio es lo que pagaríamos en VES por 1 USDT, que es justamente
  // la referencia que se usa como "tasa paralela".
  //
  // Los anuncios patrocinados/fijados traen `privilegeType` (ej. 1); los
  // orgánicos lo traen null. Los descartamos antes de tomar los primeros N
  // y promediar, para no dejar que un anuncio pago (a veces con precio
  // fuera de línea) distorsione el promedio.
  private async fetchAndCacheUsdtRate(): Promise<void> {
    const url = this.config.get<string>('binanceP2pUrl')!;
    const rows = this.config.get<number>('usdtFetchRows', 20);
    const sampleSize = this.config.get<number>('usdtSampleSize', 10);

    try {
      const { data } = await axios.post<BinanceP2PResponse>(
        url,
        { page: 1, rows, payTypes: [], asset: 'USDT', tradeType: 'BUY', fiat: 'VES', publisherType: null },
        { timeout: 10_000, headers: { 'Content-Type': 'application/json' } },
      );

      const organicPrices = (data?.data ?? [])
        .filter((ad) => !ad.privilegeType)
        .map((ad) => parseFloat(ad.adv.price))
        .filter((price) => Number.isFinite(price) && price > 0)
        .slice(0, sampleSize);

      if (organicPrices.length === 0) {
        throw new Error('La respuesta del P2P de Binance no trajo anuncios orgánicos utilizables');
      }

      const average = organicPrices.reduce((sum, p) => sum + p, 0) / organicPrices.length;

      this.usdtCache = { rate: average, updatedAt: new Date(), source: 'binance_p2p' };
      await this.persistSnapshot();
    } catch (error) {
      // Igual que con el BCV: si ya había un valor previo (manual o de un
      // fetch anterior), preferimos seguir sirviéndolo antes que romper la
      // request. Si nunca hubo ninguno, queda en null (ver getSnapshotForTransaction).
      if (this.usdtCache) {
        this.logger.warn(
          `No se pudo refrescar la tasa USDT desde Binance P2P, usando último valor cacheado (${this.usdtCache.source}, ${this.usdtCache.updatedAt.toISOString()}). ${error}`,
        );
        return;
      }

      this.logger.warn(
        `No se pudo obtener la tasa USDT desde Binance P2P y no hay cache previo. Usa POST /rates/usdt como fallback manual. ${error}`,
      );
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
