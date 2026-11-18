FROM node:22-bookworm
RUN apt-get update \
    && apt-get install -y --no-install-recommends age git python3 sqlite3 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=caddy:2.11.9 /usr/bin/caddy /usr/local/bin/caddy
