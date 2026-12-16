FROM node:22-alpine@sha256:2dcba0c1231f6aeb65339ab6c76a46f4c1e5f697de5a48243abdcbf50edbc498 AS base
WORKDIR /usr/src/app

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM base AS runtime
RUN apk add --no-cache ffmpeg \
    && ffmpeg -version && ffprobe -version \
    && mkdir logs && chown node:node logs
ENV NODE_ENV=production
COPY --from=build /usr/src/app/package.json ./
COPY --from=build /usr/src/app/node_modules ./node_modules
COPY --from=build /usr/src/app/dist ./dist
COPY scripts/recover-stranded-videos.js ./scripts/
USER node
EXPOSE 8080
CMD ["node", "dist/server.js"]
