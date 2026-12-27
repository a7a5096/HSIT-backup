FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends libcurl4 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm install --include=dev --ignore-scripts
COPY backend ./backend
COPY test ./test
COPY dist ./dist
COPY operator ./operator
COPY exchange ./exchange
RUN npm test && npm prune --omit=dev && npm cache clean --force
RUN chown -R node:node /app
USER node
ENV NODE_ENV=production PORT=10000 LAUNCH_APPROVED=false IDENTITY_BRIDGE_VERIFIED=false CASINO_MONGODB_DATABASE=hsit_casino
EXPOSE 10000
CMD ["node", "backend/server.mjs"]
