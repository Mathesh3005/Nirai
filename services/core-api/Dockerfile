FROM node:20-alpine

WORKDIR /app

COPY services/core-api/package*.json ./
RUN npm ci

COPY services/core-api/tsconfig.json ./
COPY services/core-api/src ./src
COPY services/core-api/migrations ./migrations
COPY packages/contract/schemas ./contract-schemas

RUN npm run build && npm prune --omit=dev

EXPOSE 4100

ENV PORT=4100
ENV NODE_ENV=production
ENV CONTRACT_SCHEMAS_DIR=/app/contract-schemas

CMD ["npm", "start"]
