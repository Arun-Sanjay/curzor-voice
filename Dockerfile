# Curzor Voice: web app + server in one image, served on port 3000.
FROM node:24-slim AS build
WORKDIR /app
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci --no-audit --no-fund
COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci --no-audit --no-fund
COPY shared ./shared
COPY packs ./packs
COPY web ./web
COPY server ./server
RUN cd web && npm run build
RUN cd server && npm run build && npm prune --omit=dev --omit=optional

FROM node:24-slim
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/node_modules ./server/node_modules
COPY --from=build /app/server/package.json ./server/package.json
COPY --from=build /app/web/dist ./web/dist
COPY --from=build /app/packs ./packs
EXPOSE 3000
CMD ["node", "server/dist/server.mjs"]
