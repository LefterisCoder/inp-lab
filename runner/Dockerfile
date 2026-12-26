# The official Playwright image already carries a Chromium build matching this
# Playwright version, plus the shared libraries Chromium needs on Debian/Ubuntu.
FROM mcr.microsoft.com/playwright:v1.66.1-noble

# Browsers are baked into the image at /ms-playwright; don't download them again.
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    NODE_ENV=production \
    CI=1

WORKDIR /app

COPY package.json package-lock.json ./
# npm goes once it has done its work: the libraries it brings along are only a liability.
RUN npm ci --omit=dev && npm cache clean --force && rm -rf "$(npm root -g)/npm"

COPY tsconfig.json ./
COPY src ./src
COPY fixtures ./fixtures

# Chromium's sandbox needs an unprivileged user: it refuses to start as root.
# pwuser ships with the Playwright image.
USER pwuser

ENTRYPOINT ["node", "src/cli.ts"]
CMD ["--help"]
