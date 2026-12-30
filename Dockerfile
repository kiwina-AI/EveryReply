# syntax=docker/dockerfile:1
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages ./packages
RUN npm ci --omit=dev --ignore-scripts

FROM node:22-alpine
RUN apk add --no-cache su-exec \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
WORKDIR /app
ENV NODE_ENV=production \
    JSON_STORE_PATH=/data/everyreply.json \
    UPLOAD_DIR=/data/uploads \
    PORT=8080
COPY --from=deps /app/node_modules ./node_modules
COPY package.json LICENSE NOTICE ./
COPY packages ./packages
COPY db/schema.sql ./db/schema.sql
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "packages/server/src/main.js"]
ARG GIT_SHA=unknown
ENV GIT_SHA=$GIT_SHA
RUN printf '%s' "$GIT_SHA" > /app/COMMIT
