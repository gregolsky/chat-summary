# node:24-alpine (24.22.3), digest pinned 2026-11-28. Bump tag + digest together.
FROM node:26-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5
WORKDIR /app
COPY store.mjs config.mjs prompt.mjs server.mjs cli.mjs ./
RUN mkdir /data && chown node:node /data
USER node
ENV NODE_OPTIONS=--disable-warning=ExperimentalWarning
EXPOSE 8080
CMD ["node", "server.mjs"]
