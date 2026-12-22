FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS frontend
WORKDIR /src
COPY package.json ./
COPY inventory-front-end/package*.json ./inventory-front-end/
WORKDIR /src/inventory-front-end
RUN npm ci
COPY inventory-front-end/ ./
RUN npm run build

FROM debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c AS backend
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY inventory_system/ ./
RUN cmake -S . -B /build -DCMAKE_BUILD_TYPE=Release \
    && cmake --build /build --parallel 2 \
    && ctest --test-dir /build --output-on-failure

FROM frontend AS tests
WORKDIR /src
COPY tests/ ./tests/
COPY --from=backend /build/inventory-api /usr/local/bin/inventory-api
ENV INVENTORY_API_BIN=/usr/local/bin/inventory-api
RUN npm --prefix inventory-front-end test && node --test tests/api.integration.test.mjs

FROM debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends libstdc++6 ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 inventory \
    && useradd --uid 10001 --gid inventory --no-create-home inventory \
    && mkdir -p /app/data && chown inventory:inventory /app/data
WORKDIR /app
COPY --from=tests /usr/local/bin/inventory-api /app/inventory-api
COPY --from=frontend /src/inventory-front-end/dist /app/web
USER 10001:10001
EXPOSE 8080
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl --fail --silent http://127.0.0.1:8080/api/health || exit 1
ENTRYPOINT ["/app/inventory-api"]
CMD ["--bind", "0.0.0.0", "--port", "8080", "--database", "/app/data/inventory.sqlite", "--static-dir", "/app/web"]
