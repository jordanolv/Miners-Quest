# Image de l'API du classement. Contexte de build = RACINE du dépôt (le code partagé ../shared
# est compilé avec l'API) :   docker build -f server/Dockerfile .
FROM node:22-alpine AS build
WORKDIR /repo
COPY shared ./shared
COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci --no-audit --no-fund
COPY server ./server
RUN cd server && npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /repo/server/package.json ./package.json
COPY --from=build /repo/server/node_modules ./node_modules
COPY --from=build /repo/server/dist ./
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "index.js"]
