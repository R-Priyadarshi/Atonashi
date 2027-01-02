FROM node:20-alpine

WORKDIR /app

# The packages first: this layer is used again as long as they stay the same.
COPY package.json package-lock.json ./
COPY server/package.json server/package-lock.json ./server/
RUN npm ci --omit=dev

COPY client ./client
COPY server ./server
COPY LICENSE THIRD_PARTY_NOTICES.md ./

USER node
ENV PORT=3000
EXPOSE 3000

CMD ["npm", "start"]
