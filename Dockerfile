FROM node:20-bookworm-slim

# git is required because Baileys pulls one dependency (libsignal) from GitHub
RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev && npm cache clean --force

COPY src ./src

# WhatsApp session is stored here: mount a volume so you only link once
RUN mkdir -p /app/auth && chown -R node:node /app

USER node

ENV NODE_ENV=production \
    AUTH_DIR=/app/auth \
    PORT=3000

EXPOSE 3000
VOLUME ["/app/auth"]

CMD ["node", "src/index.js"]
