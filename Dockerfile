FROM node:22-slim
# Prisma needs OpenSSL to talk to the database
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
COPY prisma prisma
RUN npm ci --omit=dev
COPY src src
USER node
EXPOSE 3000
# Brings the tables up to date first. If that fails, the server does not start
CMD ["sh", "-c", "npx prisma migrate deploy && exec node src/index.js"]
