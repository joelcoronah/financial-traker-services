# syntax=docker/dockerfile:1

# ---- build: única instalación completa (con dev deps) + compila + poda ----
# OJO: no dividir esto en dos `npm install` separados (uno por etapa). Como
# las etapas de Docker corren en paralelo cuando no dependen entre sí,
# tener un segundo `npm install` en la etapa "runtime" duplica en simultáneo
# la descarga/instalación de deps + generación del engine de Prisma +
# binarios de sharp, y puede tumbar droplets chicos por falta de RAM.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm install
COPY . .
RUN npm run build
# Poda devDependencies del MISMO node_modules ya instalado (operación local,
# sin red) en vez de reinstalar desde cero — mucho más liviano.
RUN npm prune --omit=dev

# ---- runtime: imagen final, solo copia lo ya construido/podado ----
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY package.json ./

EXPOSE 3000

# Aplica migraciones pendientes, siembra las categorías por defecto SOLO si
# la tabla está vacía (bootstrap del primer deploy — ver prisma/seed.js; no
# recrea categorías que hayas borrado a propósito en deploys posteriores) y
# recién ahí levanta el server. Si algún paso falla, el contenedor no
# arranca (falla rápido y visible en los logs de Dokploy en vez de servir
# con un schema desalineado o sin categorías).
CMD ["sh", "-c", "npx prisma migrate deploy && npx prisma db seed && node dist/main.js"]
