# The Fairy Folio — website + LMS (Node/Express). Static site and API are served by one container.
FROM node:22-alpine
ENV NODE_ENV=development
WORKDIR /app/server

# install dependencies first (cached layer)
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev

# application code and the public website (the server serves css/, js/, assets/ and index.html from /app)
COPY server/ ./
COPY css /app/css
COPY js /app/js
COPY assets /app/assets
COPY index.html /app/index.html
COPY content /app/content
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/entrypoint.sh && chmod +x /usr/local/bin/entrypoint.sh \
 && mkdir -p /app/server/storage && chown -R node:node /app/server/storage

USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1 || exit 1
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
