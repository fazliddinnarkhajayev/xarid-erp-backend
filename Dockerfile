FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json nest-cli.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# Operatsion skriptlar (administrator yaratish/parol tiklash) — docker exec orqali
COPY scripts ./scripts
EXPOSE 3000
# Migratsiya (+ bo‘sh bazada demo seed) va API
CMD ["sh", "-c", "node dist/database/migrate.js ${SEED_DEMO:+--seed} && node dist/main.js"]
