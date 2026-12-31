# SPDX-License-Identifier: AGPL-3.0-or-later
FROM node:22-alpine AS build
WORKDIR /src
COPY tools/kit ./tools/kit
COPY tools/deck ./tools/deck
COPY tools/code/src ./tools/code/src
COPY rooms/src ./rooms/src
COPY rooms/build.mjs ./rooms/build.mjs
RUN node rooms/build.mjs

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3040
ENV HOST=0.0.0.0
COPY --chown=node:node rooms/server.mjs rooms/letter.mjs ./
COPY --from=build --chown=node:node /src/rooms/dist ./dist
USER node
EXPOSE 3040
CMD ["node", "server.mjs"]
