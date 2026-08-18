# Finanzas Personales — Backend

API en NestJS + TypeScript + Prisma + SQLite para una app personal de
finanzas orientada al contexto venezolano (múltiples monedas de referencia:
VES, USD BCV, EUR BCV y USDT paralelo).

## Stack

- **NestJS 11** + TypeScript
- **Prisma 6** + **SQLite** (archivo local `dev.db`, sin servidor de DB)
- **Multer** para subir comprobantes/facturas a disco (`/uploads`)
- `class-validator` / `class-transformer` para DTOs

## El problema de las monedas (resumen)

- **VES**: lo que realmente se paga en efectivo/pago móvil.
- **USD BCV** / **EUR BCV**: tasas oficiales, vienen de
  `https://bcv-api.netlify.app/api/rates`.
- **USDT**: tasa paralela/cripto, no la da el BCV. Se obtiene automáticamente
  como el promedio de los primeros `USDT_SAMPLE_SIZE` anuncios **no
  patrocinados** del P2P de Binance para USDT/VES (ver sección dedicada más
  abajo). `POST /rates/usdt` sigue disponible como override manual.

**Cada transacción congela un snapshot de las tasas vigentes al crearla**
(`rateSnapshot`, guardado como JSON) y el monto ya convertido a VES
(`amountVES`). Ese snapshot nunca se recalcula, así el histórico no se
distorsiona cuando las tasas cambien. El único lugar donde se usa la tasa
**actual** (no la histórica) es `GET /summary`, que da una "foto de hoy" del
valor de todo lo acumulado.

## Setup

```bash
npm install
cp .env.example .env      # ajusta valores si hace falta
npx prisma migrate dev    # crea dev.db y aplica el schema (ya aplicado una vez en este repo)
npm run start:dev         # levanta con watch en http://localhost:3000
```

Scripts relevantes (`package.json`):

| Script                  | Qué hace                                      |
| ------------------------ | ---------------------------------------------- |
| `npm run start:dev`      | Servidor con recarga en caliente               |
| `npm run build`          | Compila a `dist/`                              |
| `npm run start:prod`     | Corre el build compilado (`dist/main.js`)      |
| `npm run prisma:studio`  | UI para explorar/editar la DB SQLite           |
| `npm run prisma:migrate` | Crea/aplica una nueva migración tras tocar el schema |

## Variables de entorno (`.env`)

Ver `.env.example`. Las más relevantes:

- `PORT` — puerto de la API (default `3000`)
- `DATABASE_URL` — ruta del archivo SQLite (default `file:./dev.db`)
- `UPLOADS_DIR` — carpeta donde se guardan los comprobantes (default `uploads`)
- `CORS_ORIGIN` — origen(es) permitido(s), separados por coma (default `http://localhost:5173`)
- `BCV_API_URL` — URL de la API de tasas oficiales
- `RATES_CACHE_MINUTES` — cuánto se cachea la respuesta del BCV antes de refrescar (default `60`)
- `BINANCE_P2P_URL` — endpoint de anuncios P2P usado para la tasa USDT
- `USDT_CACHE_MINUTES` — cuánto se cachea la tasa USDT antes de refrescarla (default `30`, más corto que el BCV porque cambia más seguido)
- `USDT_SAMPLE_SIZE` — cuántos anuncios no patrocinados se promedian (default `10`)
- `USDT_FETCH_ROWS` — cuántos anuncios se piden a Binance antes de filtrar patrocinados (default `20`)
- `API_KEY` — opcional, ver sección de auth abajo

## Endpoints

### Tasas — `RatesModule`

- `GET /rates/today` → `{ usdBcv, eurBcv, usdt, date, updatedAt }`
  Cachea la respuesta del BCV (`RATES_CACHE_MINUTES`) y la tasa USDT
  (`USDT_CACHE_MINUTES`) en memoria, y persiste cada refresh en
  `RateSnapshot` como histórico. Un cron (`@Cron(EVERY_30_MINUTES)` en
  `rates.service.ts`) refresca ambas en background, así el cache casi
  siempre está tibio cuando llega una request.
- `POST /rates/usdt` — body `{ rate: number }`. Override **manual** de la
  tasa paralela (por ejemplo si Binance no es alcanzable, o querés forzar
  un valor puntual). Dura hasta el próximo refresh automático.

#### Fuente automática de la tasa USDT (P2P de Binance)

`fetchAndCacheUsdtRate()` en `rates.service.ts`:

1. Pide `POST /bapi/c2c/v2/friendly/c2c/adv/search` con
   `{ asset: "USDT", fiat: "VES", tradeType: "BUY" }` — al pedir "BUY"
   (nosotros comprando USDT), Binance devuelve los anuncios de gente
   **vendiendo** USDT, ordenados de menor a mayor precio. Ese precio es lo
   que pagaríamos en VES por 1 USDT.
2. Descarta los anuncios con `privilegeType` presente (patrocinados/fijados
   arriba del listado, pueden tener precio fuera de línea).
3. Toma los primeros `USDT_SAMPLE_SIZE` anuncios orgánicos restantes y
   promedia su `price`.
4. Si el fetch falla (red, Binance bloqueado en la región, etc.), se
   mantiene el último valor cacheado (manual o automático) y se loguea un
   warning — nunca tumba la request. Si nunca hubo ningún valor, `usdt`
   sigue devolviendo `null` hasta que se refresque con éxito o se use
   `POST /rates/usdt`.

### Transacciones — `TransactionsModule`

- `POST /transactions` — body:
  ```json
  {
    "type": "expense",
    "date": "2026-08-15",
    "amountOriginal": 25,
    "currencyOriginal": "USD",
    "category": "servicios",
    "description": "factura de luz de julio",
    "paymentMethod": "zelle"
  }
  ```
  Obtiene la tasa vigente, la congela en `rateSnapshot` y calcula
  `amountVES`. Si `currencyOriginal` es `USDT` y aún no se ha seteado
  ninguna tasa USDT, responde `502` pidiendo usar `POST /rates/usdt` primero.

- `POST /transactions/upload` — `multipart/form-data` con un campo de
  archivo `file` (jpg/png/webp, máx 8MB) + los mismos campos de arriba como
  texto. Guarda la imagen en `UPLOADS_DIR` con nombre UUID y crea la
  transacción con `receiptImageUrl` apuntando a `/uploads/<archivo>`.

- `GET /transactions?from=&to=&type=&category=&currencyOriginal=&page=&limit=`
  Paginado simple, ordenado por fecha descendente.

- `GET /transactions/:id`, `PATCH /transactions/:id`, `DELETE /transactions/:id`
  El `PATCH` **nunca** vuelve a consultar tasas: si cambian `amountOriginal`
  o `currencyOriginal`, `amountVES` se recalcula con el `rateSnapshot`
  original (histórico), no con la tasa actual.

### Resumen — `SummaryModule`

- `GET /summary?from=&to=` (default: mes calendario actual). Devuelve
  totales de ingresos/gastos/balance y desglose por categoría en las 4
  vistas (VES, USD, EUR, USDT), convertidos con la **tasa actual** a partir
  de `amountVES` ya guardado.

## Archivos subidos

Se sirven como estáticos en `/uploads/<nombre>` (configurado en
`app.module.ts` vía `ServeStaticModule`). La carpeta se crea automáticamente
si no existe.

## Auth (opcional, deshabilitada por defecto)

`src/common/guards/api-key.guard.ts` trae un `ApiKeyGuard` simple por
header `x-api-key`, pensado para cuando la app deje de correr solo en
`localhost`. No está aplicado en ningún controller. Para activarlo:

1. Define `API_KEY` en `.env`.
2. Agrega `@UseGuards(ApiKeyGuard)` al controller/método que quieras
   proteger (o regístralo global en `main.ts`).

Si `API_KEY` no está definida, el guard no bloquea nada.

## Estructura

```
src/
  config/           # lectura de .env
  prisma/           # PrismaService/PrismaModule (global)
  rates/            # RatesModule + util de conversión de moneda
  transactions/      # TransactionsModule (CRUD, upload, filtros)
  summary/          # SummaryModule
  common/guards/    # ApiKeyGuard opcional
prisma/
  schema.prisma     # Transaction, RateSnapshot
  migrations/
uploads/            # comprobantes subidos (gitignored, salvo .gitkeep)
```

## Notas de diseño / decisiones tomadas

- **Prisma 6, no 7**: Prisma 7 requiere mover la conexión a
  `prisma.config.ts` y pasar un *driver adapter* al `PrismaClient`
  (arquitectura nueva), lo cual añade complejidad innecesaria para una app
  personal con SQLite. Se fijó `prisma`/`@prisma/client` en `6.19.3`
  (`--save-exact`) para que el schema clásico (`datasource { url = ... }`)
  siga funcionando. Se puede migrar a 7 más adelante siguiendo
  https://pris.ly/d/prisma7-client-config si hace falta.
- **`byCategory` en el resumen** sale como **neto** por categoría (ingresos
  suman, gastos restan). Si una misma categoría se usa tanto para ingresos
  como gastos, el número refleja el efecto neto en el periodo.
- Los enums `TransactionType` (`income`/`expense`) y `CurrencyCode`
  (`VES`/`USD`/`EUR`/`USDT`) viven en `prisma/schema.prisma` y se reusan
  como fuente de verdad en los DTOs (`@IsEnum` importando desde
  `@prisma/client`).
