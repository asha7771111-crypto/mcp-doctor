FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci
COPY src ./src
RUN npm run build

FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY --from=builder /app/dist ./dist
ENTRYPOINT ["node", "/app/dist/cli.js", "--mcp"]
