FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY public/ ./public/
COPY scripts/build.mjs ./scripts/build.mjs
COPY tgcloud/lib/engine.js tgcloud/lib/impression-rules.js ./tgcloud/lib/
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV HOST=0.0.0.0 PORT=4181 VALIK_DATABASE_PATH=/data/valik.sqlite
RUN install -d -m 700 -o node -g node /data \
    && install -m 600 -o node -g node /dev/null /data/.keep
COPY package.json server.mjs ./
COPY server/ ./server/
COPY tgcloud/lib/ ./tgcloud/lib/
COPY --from=build /app/dist ./dist/
USER node
VOLUME ["/data"]
EXPOSE 4181
CMD ["node", "server.mjs"]
