FROM node:26.15.1-trixie-slim AS build
WORKDIR /build

# The end-to-end tests pull in Playwright; the image does not need its browsers.
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:26.15.1-trixie-slim
WORKDIR /app
# The server bundle is self-contained: it imports only Node built-ins, so the runtime
# image needs no node_modules at all.
COPY --from=build /build/dist/web ./

# npm brings libraries of its own that nothing here runs.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /opt/yarn*

ENV NODE_ENV=production PORT=4000
# The node image already ships an unprivileged "node" user.
USER node

EXPOSE 4000
CMD ["node", "server/server.mjs"]
