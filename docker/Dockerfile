# Pacegate server image. Build from the repo root: docker build -f docker/Dockerfile .
# The dashboard build is the same on every platform, so it runs once on the build machine's platform.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /src
COPY . .
RUN node scripts/build-dashboard.js

FROM node:22-alpine
LABEL org.opencontainers.image.source="https://github.com/farisbasha/pacegate" \
      org.opencontainers.image.title="Pacegate" \
      org.opencontainers.image.description="Usage budgets, model rules and a live usage dashboard for Claude Code teams. Hooks only, self-hosted." \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production DATA_DIR=/data PORT=8787 HOST=0.0.0.0
WORKDIR /app
COPY --from=build /src/package.json /src/LICENSE ./
COPY --from=build /src/bin ./bin
COPY --from=build /src/src ./src
COPY --from=build /src/dashboard/dist ./dashboard/dist
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
STOPSIGNAL SIGTERM
CMD ["node", "bin/pacegate.js", "server"]
