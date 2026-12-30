FROM node:24-alpine AS base

WORKDIR /app

COPY package*.json ./

RUN --mount=type=secret,id=npm_ca \
    if [ -f /run/secrets/npm_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/npm_ca; fi && \
    npm ci --omit=dev --no-audit --no-fund --fetch-retries=1

COPY --chown=node:node . .

USER node

EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -Y off --quiet --tries=1 --spider http://127.0.0.1:3000/health/ready || exit 1

CMD ["node", "src/index.js"]
