# Finanzas Personales — Backend

API en NestJS + TypeScript + Prisma + PostgreSQL para una app personal de
finanzas orientada al contexto venezolano (múltiples monedas de referencia:
VES, USD BCV, EUR BCV y USDT paralelo).

## Stack

- **NestJS 11** + TypeScript
- **Prisma 6** + **PostgreSQL**
- **Multer + sharp** para recibir y comprimir comprobantes/facturas — se
  guardan como base64 directamente en la fila de la transacción (sin disco,
  sin volumen persistente). Pensado para bajo volumen (≤50 registros/mes);
  si el volumen crece conviene volver a un storage externo (S3/Spaces).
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

Necesitás un Postgres corriendo (local con Docker o uno remoto):

```bash
docker compose up -d      # levanta Postgres en localhost:5432 (ver docker-compose.yml)
```

```bash
npm install
cp .env.example .env      # ajusta DATABASE_URL y demás valores si hace falta
npx prisma migrate dev    # aplica el schema (ya aplicado una vez en este repo)
npx prisma db seed        # siembra las categorías por defecto (idempotente)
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
- `DATABASE_URL` — cadena de conexión a Postgres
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
  archivo `file` (jpg/png/webp, máx 8MB de original) + los mismos campos de
  arriba como texto. La imagen se recomprime a webp (`sharp`, ancho máx.
  1280px, calidad 70) y se guarda como base64 en la fila de la transacción
  — no toca disco. La respuesta trae `receiptImageUrl` apuntando a
  `GET /transactions/:id/receipt`.
- `GET /transactions/:id/receipt` — sirve el comprobante (bytes + el
  `Content-Type` real, ej. `image/webp`). `404` si la transacción no tiene
  comprobante.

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

## Comprobantes (imágenes)

No se guardan en disco. `POST /transactions/upload` comprime la imagen a
webp (`src/transactions/image-compression.util.ts`) y la guarda como base64
en las columnas `receiptImage`/`receiptImageMime` de `Transaction`. Se
sirven vía `GET /transactions/:id/receipt`, que decodifica el base64 y
responde el binario con el `Content-Type` correcto. Los listados y el
detalle nunca traen el base64 completo (se omite con `Prisma.TransactionOmit`
en `transactions.service.ts`) para no inflar esas respuestas.

Esto es deliberadamente simple para el volumen esperado (≤50 registros/mes).
Si el volumen crece, conviene mover el storage a algo externo (DO Spaces/S3)
en vez de la DB.

## Auth (opcional, deshabilitada por defecto)

`src/common/guards/api-key.guard.ts` trae un `ApiKeyGuard` simple por
header `x-api-key`, pensado para cuando la app deje de correr solo en
`localhost`. No está aplicado en ningún controller. Para activarlo:

1. Define `API_KEY` en `.env`.
2. Agrega `@UseGuards(ApiKeyGuard)` al controller/método que quieras
   proteger (o regístralo global en `main.ts`).

Si `API_KEY` no está definida, el guard no bloquea nada.

## Deploy (Dokploy, en el droplet de DigitalOcean)

Dokploy es 100% UI — no hay un archivo de config en este repo (a diferencia
de Kamal). Solo necesita el [`Dockerfile`](Dockerfile), que ya trae todo:
build multi-stage, el binaryTarget de Prisma para correr en Alpine/musl, y
en cada arranque del contenedor corre automáticamente, en orden,
`prisma migrate deploy` (aplica migraciones pendientes) → `prisma db seed`
(siembra/actualiza las categorías por defecto — es idempotente vía upsert,
así que repetirlo en cada deploy no duplica nada ni pisa ediciones tuyas) →
recién ahí `node dist/main.js`. Si cualquiera de los dos primeros pasos
falla, el contenedor no arranca.

**Antes del primer deploy:**

1. **Liberar el droplet de Coolify** — Dokploy también corre su propio
   Traefik en los puertos 80/443, así que van a chocar. Si el droplet va a
   ser solo para Dokploy, desinstalá Coolify; si necesitás mantenerlo para
   otra cosa, al menos parale el proxy (`docker stop coolify-proxy`).
2. Instalar Dokploy en el droplet (un curl/script desde su dashboard, según
   su doc oficial).

**Deploy, desde el dashboard de Dokploy:**

1. Creá un **Project** (ej. `finanzas`) para agrupar la app y su DB — así
   queda separado de tus otros proyectos en el mismo droplet.
2. Dentro del proyecto, agregá un recurso **Database → PostgreSQL**.
   Dokploy le arma el volumen persistente solo; no hace falta configurar
   nada de storage a mano. Copiá el connection string interno que te da
   (host = nombre del servicio dentro de la red de Docker que arma Dokploy
   para el proyecto, típicamente algo como `finanzas-postgres`).
3. Agregá un recurso **Application**, conectá este repo (Git provider) y
   elegí **Build Type: Dockerfile** (usa el `Dockerfile` de la raíz, no
   hace falta tocar nada).
4. En **Environment**, cargá las variables de [`.env.example`](.env.example):
   - `DATABASE_URL` → el connection string interno del paso 2
   - `CORS_ORIGIN` → dominio real de tu frontend
   - el resto (`BCV_API_URL`, `RATES_CACHE_MINUTES`, `BINANCE_P2P_URL`,
     `USDT_CACHE_MINUTES`, `USDT_SAMPLE_SIZE`, `USDT_FETCH_ROWS`, `API_KEY`)
     tal como están en el ejemplo.
5. En **Domains/Ports**, exponé el puerto `3000` del contenedor con el
   dominio o subdominio que quieras para esta API (Dokploy gestiona el SSL
   solo si tenés un dominio apuntando).
6. **Deploy**. Mirá los logs del build/deploy ahí mismo: deberías ver la
   migración aplicándose y después `🚀 API corriendo en http://localhost:3000`.

Para conectarte a esa Postgres desde tu máquina, Dokploy no la expone a
internet por defecto — usá un túnel SSH al droplet (`ssh -L 5433:localhost:<puerto-interno> root@<DROPLET_IP> -N`) o el shell que Dokploy ofrece contra el contenedor de la DB desde su propio dashboard.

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
  schema.prisma     # Transaction, RateSnapshot, Category
  migrations/
  seed.js           # categorías por defecto (npx prisma db seed, idempotente)
Dockerfile          # imagen que construye/despliega Dokploy
docker-compose.yml  # Postgres local para desarrollo (docker compose up -d)
```

## Notas de diseño / decisiones tomadas

- **Prisma 6, no 7**: Prisma 7 requiere mover la conexión a
  `prisma.config.ts` y pasar un *driver adapter* al `PrismaClient`
  (arquitectura nueva), lo cual añade complejidad innecesaria para esta app.
  Se fijó `prisma`/`@prisma/client` en `6.19.3` (`--save-exact`) para que el
  schema clásico (`datasource { url = ... }`) siga funcionando. Se puede
  migrar a 7 más adelante siguiendo https://pris.ly/d/prisma7-client-config
  si hace falta.
- **`byCategory` en el resumen** sale como **neto** por categoría (ingresos
  suman, gastos restan). Si una misma categoría se usa tanto para ingresos
  como gastos, el número refleja el efecto neto en el periodo.
- Los enums `TransactionType` (`income`/`expense`) y `CurrencyCode`
  (`VES`/`USD`/`EUR`/`USDT`) viven en `prisma/schema.prisma` y se reusan
  como fuente de verdad en los DTOs (`@IsEnum` importando desde
  `@prisma/client`).
