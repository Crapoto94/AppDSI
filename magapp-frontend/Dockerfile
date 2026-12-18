FROM node:lts-alpine AS builder
WORKDIR /app

RUN apk add --no-cache make gcc g++ python3

COPY package*.json ./
RUN npm ci

COPY . .
# PdfCraft : gros fichiers stockés compressés dans git (> 100 Mo refusés par GitHub), cf. scripts/update-pdfcraft.sh
RUN find public/pdfcraft -name '*.gz' -exec gunzip -f {} +
RUN npm run build

FROM nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf.template /etc/nginx/templates/default.conf.template

EXPOSE 5174
