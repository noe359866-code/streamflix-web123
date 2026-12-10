# Imagen mínima para hosts que despliegan contenedores (Fly.io, Koyeb en modo
# Docker, Coolify, o un VPS propio). La app es Node puro sin build: solo
# dependencias de producción y `public/`.
#
# El contexto de build es la RAÍZ del repositorio, no esta carpeta:
#   docker build -f deploy/fly/Dockerfile -t streamflix .
# Vive aquí a propósito: Beamup (Dokku) sólo usa el buildpack cuando la raíz
# no tiene un `Dockerfile`; con uno en la raíz, el build pasaría a ser de
# imagen y perdería el flujo Herokuish que Beamup soporta.
FROM node:22-alpine AS base
WORKDIR /app
ENV NODE_ENV=production

# Dependencias de producción con lockfile reproducible. `--ignore-scripts`
# evita ejecutar código de instalación de terceros; undici es JS puro.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force

COPY . .

# El proceso no necesita root ni escribir en disco.
USER node

# Render, Railway, Koyeb y Fly inyectan PORT; 3000 es el defecto local.
ENV PORT=3000
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
