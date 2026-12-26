FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS frontend
WORKDIR /src
COPY package.json ./
COPY inventory-front-end/package*.json ./inventory-front-end/
WORKDIR /src/inventory-front-end
RUN npm ci
COPY inventory-front-end/ ./
RUN npm run build && npm test

FROM alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf AS base
RUN apk upgrade --no-cache && apk add --no-cache libstdc++

FROM base AS backend
RUN apk add --no-cache build-base cmake
WORKDIR /src
COPY inventory_system/ ./
RUN cmake -S . -B /build -DCMAKE_BUILD_TYPE=Release \
    && cmake --build /build --parallel 2 \
    && ctest --test-dir /build --output-on-failure

FROM base AS tests
RUN apk add --no-cache nodejs
WORKDIR /src
COPY tests/ ./tests/
COPY --from=backend /build/inventory-api /usr/local/bin/inventory-api
ENV INVENTORY_API_BIN=/usr/local/bin/inventory-api
RUN node --test tests/api.integration.test.mjs

FROM base AS runtime
RUN addgroup -g 10001 inventory \
    && adduser -D -H -u 10001 -G inventory inventory \
    && mkdir -p /app/data && chown inventory:inventory /app/data
WORKDIR /app
COPY --from=tests /usr/local/bin/inventory-api /app/inventory-api
COPY --from=frontend /src/inventory-front-end/dist /app/web
USER 10001:10001
EXPOSE 8080
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/api/health || exit 1
ENTRYPOINT ["/app/inventory-api"]
CMD ["--bind", "0.0.0.0", "--port", "8080", "--database", "/app/data/inventory.sqlite", "--static-dir", "/app/web"]
