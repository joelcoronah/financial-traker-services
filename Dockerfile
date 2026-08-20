# syntax=docker/dockerfile:1

# ---- build: instala TODAS las deps (hacen falta las de dev para compilar) y compila TS ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm install
COPY . .
RUN npm run build

# ---- runtime: imagen final, solo deps de producción ----
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY prisma ./prisma
# postinstall (prisma generate) corre acá también, con el binaryTarget musl
# ya declarado en schema.prisma — necesario para que el query engine ande
# en esta imagen alpine.
RUN npm install --omit=dev
COPY --from=build /app/dist ./dist

EXPOSE 3000

# Aplica migraciones pendientes y recién ahí levanta el server. Si
# `migrate deploy` falla, el contenedor no arranca (falla rápido y visible
# en los logs de Dokploy en vez de servir con un schema desalineado).
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]
