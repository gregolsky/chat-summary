# node:24-alpine (24.22.3), digest pinned 2026-11-28. Bump tag + digest together.
FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5
WORKDIR /app
COPY store.mjs config.mjs prompt.mjs server.mjs cli.mjs ./
RUN mkdir /data && chown node:node /data
USER node
ENV NODE_OPTIONS=--disable-warning=ExperimentalWarning
EXPOSE 8080
CMD ["node", "server.mjs"]
