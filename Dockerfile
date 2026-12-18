# syntax=docker/dockerfile:1
# The server, the browser app, and Chromium for PDF export.

FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY server/package.json server/
RUN npm ci --workspaces --include-workspace-root
COPY server/ server/
RUN npm run build && npm prune --omit=dev --workspaces --include-workspace-root

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    CCA_HOST=0.0.0.0 \
    CCA_PORT=8080 \
    CCA_WEB_DIR=/app/web \
    CCA_PUBLIC_DIR=/app/server/public \
    CCA_DATA_DIR=/data \
    CCA_BROWSER=/usr/bin/chromium
WORKDIR /app
# Security updates for the OS, and no npm or corepack at runtime (the server never needs them;
# the copies bundled with the base image carry most of its scanner findings).
# Chromium prints reports to PDF (server/src/pdf.ts); the fonts cover the report's Roboto/Arial
# stack and accented text.
RUN apt-get update && apt-get upgrade -y --no-install-recommends \
 && apt-get install -y --no-install-recommends chromium fonts-roboto-unhinted fonts-liberation fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
COPY --from=build /src/node_modules ./node_modules
COPY --from=build /src/server/package.json ./server/
COPY --from=build /src/server/dist ./server/dist
COPY server/public ./server/public
COPY web ./web
# The SQLite database (and, without CCA_MASTER_KEY, the master key) live in /data: mount a volume there.
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.CCA_PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server/dist/index.js"]
