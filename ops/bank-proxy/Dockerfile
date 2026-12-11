# L-02 member bank-proxy. F-11 LLM gateway has its own image. Build context: repository root.
FROM node:22.21.1-alpine3.22@sha256:b2358485e3e33bc3a33114d2b1bdb18cdbe4df01bd2b257198eb51beb1f026c5
WORKDIR /app/ops/bank-proxy
COPY ops/bank-proxy/package.json ops/bank-proxy/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY ops/bank-proxy/bank-proxy.ts ops/bank-proxy/registry-pg.mjs ops/bank-proxy/main.ts ops/bank-proxy/map-draft.ts ./
COPY ops/bank-proxy/mail-ingress.ts ./
COPY ops/lifecycle/protocol.mjs /app/ops/lifecycle/protocol.mjs
COPY ops/llm-gateway/client.mjs /app/ops/llm-gateway/client.mjs
COPY web/scripts/map-summary.ts /app/web/scripts/map-summary.ts
USER node
EXPOSE 8780
CMD ["node", "/app/ops/bank-proxy/main.ts", "serve"]
