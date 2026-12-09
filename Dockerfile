# SPDX-FileCopyrightText: 2026 Junctura Contributors
# SPDX-License-Identifier: Apache-2.0

# Stage 1: install libraries from the lockfiles and build the web interface.
FROM node:24-bookworm-slim@sha256:01d566e8d94d8c619591d78652babfccd3c6992a3dffa9ed5ab39e11cf6c70e9 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY web/package.json web/package-lock.json web/
RUN npm --prefix web ci
COPY web web
COPY scripts/copy-notices.mjs scripts/
COPY LICENSE NOTICE ./
RUN npm run build

# Stage 2: a small runtime image with the server, its production libraries and the built interface.
FROM node:24-bookworm-slim@sha256:01d566e8d94d8c619591d78652babfccd3c6992a3dffa9ed5ab39e11cf6c70e9
ENV NODE_ENV=production \
    HOSPITAL_B_HOST=0.0.0.0 \
    HOSPITAL_B_PORT=5186 \
    JUNCTURA_HEALTH_DIR=/junctura-health
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY server server
COPY --from=build /app/web/dist web/dist
COPY LICENSE NOTICE ./
USER node
EXPOSE 5186
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.HOSPITAL_B_PORT||5186)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/main.mjs"]
