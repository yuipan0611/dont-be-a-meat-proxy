# L-03 Discord bot. Build context = repo root (needs client/mail-client.mts):
#   docker compose -f deploy/compose.yaml -f deploy/bot/compose.bot.yaml build bot
# node:24-alpine multi-arch index digest — same pin as HubClock (deploy/hubclock), pulled 2026-11-17.
FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5
WORKDIR /app
COPY bot/package.json bot/package-lock.json /app/bot/
RUN cd /app/bot && npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY client/mail-client.mts client/private-files.mts /app/client/
COPY client/contracts/handoff.mts /app/client/contracts/handoff.mts
COPY client/device-access.mts client/device-store.mts client/hub-db.mts client/token-applier.mts /app/client/
COPY ops/llm-gateway/client.mjs /app/ops/llm-gateway/client.mjs
COPY project-management/ /app/project-management/
# 聊天收件匣：便利貼規則與白板操作（和 Web 共用）。
COPY ops/chat-inbox/ /app/ops/chat-inbox/
# Discord 來源：讀頻道訊息與遮蔽規則（和 memory bridge 共用）。
COPY ops/memory-bridge/discord-history.ts /app/ops/memory-bridge/discord-history.ts
COPY web/git-board/api/operations.ts /app/web/git-board/api/operations.ts
COPY bot/src /app/bot/src
USER node
ENV NODE_ENV=production TZ=UTC
ENTRYPOINT ["node", "/app/bot/src/main.ts"]
CMD ["run"]
