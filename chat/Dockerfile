# ── Front du chat (React) ─────────────────────────────────────────────────────
FROM node:lts-alpine AS builder
WORKDIR /app

RUN apk add --no-cache make gcc g++ python3

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# ── Dépendances du serveur MCP (production uniquement) ────────────────────────
FROM node:lts-alpine AS mcpdeps
WORKDIR /mcp
COPY mcp/package*.json ./
RUN npm ci --omit=dev

# ── Dépendances du service de supervision externe (production uniquement) ─────
FROM node:lts-alpine AS supextdeps
WORKDIR /supext
COPY supext/package*.json ./
RUN npm ci --omit=dev

# ── Image finale : nginx (front + reverse proxy) + serveur MCP + supervision externe (Node) ──
FROM nginx:alpine
# Node pour le serveur MCP ; su-exec pour le lancer sans les droits root.
RUN apk add --no-cache nodejs su-exec
COPY --from=builder /app/dist /usr/share/nginx/html
COPY --from=mcpdeps /mcp/node_modules /opt/mcp/node_modules
COPY mcp/package.json mcp/server.js mcp/trace.js mcp/login-page.js /opt/mcp/
COPY --from=supextdeps /supext/node_modules /opt/supext/node_modules
COPY supext/package.json supext/server.js supext/trace.js /opt/supext/
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 5175
ENTRYPOINT ["/entrypoint.sh"]
