FROM node:20-alpine AS build

WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci
COPY backend/tsconfig.json ./
COPY backend/src ./src
COPY backend/tests ./tests
RUN npm run build

FROM build AS test
RUN npm test -- --run

FROM node:20-alpine

ENV NODE_ENV=production
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/backend/dist ./dist
COPY database /app/database
USER node

EXPOSE 3000
CMD ["sh", "-c", "node dist/database/migrate.js && node dist/server.js"]
