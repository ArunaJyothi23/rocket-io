FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
COPY client/package.json client/package-lock.json ./client/

RUN npm --prefix client ci

COPY server ./server
COPY web ./web
COPY client ./client

RUN npm --prefix client run build && rm -rf client/node_modules

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["node", "server/index.js"]
