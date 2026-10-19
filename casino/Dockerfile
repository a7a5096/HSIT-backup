FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY backend ./backend
COPY dist ./dist
RUN mkdir -p /var/data && chown -R node:node /app /var/data
USER node
ENV NODE_ENV=production PORT=10000 DATABASE_PATH=/var/data/hsit.sqlite LAUNCH_APPROVED=false IDENTITY_BRIDGE_VERIFIED=false
EXPOSE 10000
CMD ["node", "backend/server.mjs"]
