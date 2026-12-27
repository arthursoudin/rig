FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
     ffmpeg \
     python3 \
     python3-pil \
     fonts-liberation \
     fonts-dejavu-core \
     ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
COPY server/package.json ./server/package.json
COPY client/package.json ./client/package.json

RUN npm ci

COPY . .
RUN npm run build

RUN mkdir -p /app/data /app/storage/uploads /app/storage/clips /app/storage/exports /app/storage/assets

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4080
ENV RIG_DB_PATH=/app/data/rig.sqlite
ENV RIG_STORAGE_DIR=/app/storage

EXPOSE 4080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/dist/index.js"]
