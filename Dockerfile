FROM node:24-bookworm-slim
WORKDIR /app
COPY --chown=node:node server/package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY --chown=node:node server/*.js ./
COPY --chown=node:node server/public/ ./public/
COPY --chown=node:node server/landing/ ./landing/
USER node
ENV HTTP_HOST=0.0.0.0
EXPOSE 3000
CMD ["node", "index.js", "--demo"]
