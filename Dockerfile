# syntax=docker/dockerfile:1
# Multi-target image:
#   docker build --target api -t pingloop-api .        # API server (CMD) / worker (node dist/worker.js)
#   docker build --target web -t pingloop-web --build-arg BACKEND_URL=https://api.example.com .
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ---------------------------------------------------------------- API + worker
# The server is bundled with esbuild; the runtime image only contains the bundle, the SQL
# migrations and the two packages that must stay external (exact lockfile versions).
FROM deps AS server-build
WORKDIR /app
COPY . .
RUN npm run build:server && cd dist-server && npm install --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim AS api
WORKDIR /app
ENV NODE_ENV=production
COPY --from=server-build /app/dist-server ./
USER node
EXPOSE 4000
# Runs migrations on start (MIGRATE_ON_START=false to disable). Worker: ["node","dist/worker.js"].
# Admin CLI: docker compose exec api node dist/admin.js stats
CMD ["node", "--enable-source-maps", "dist/index.js"]

# ---------------------------------------------------------------- Web (Next.js)
FROM deps AS web-build
WORKDIR /app
COPY . .
# /api/* is proxied to the API; rewrites are fixed at build time.
ARG BACKEND_URL=http://api:4000
ENV BACKEND_URL=$BACKEND_URL NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-bookworm-slim AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
COPY --from=web-build /app/package.json /app/package-lock.json ./
COPY --from=web-build /app/node_modules ./node_modules
COPY --from=web-build /app/.next ./.next
COPY --from=web-build /app/public ./public
COPY --from=web-build /app/next.config.ts ./
USER node
EXPOSE 3000
CMD ["npm", "run", "start"]
