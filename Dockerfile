FROM node:24-bookworm-slim AS frontend
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html tsconfig.json vite.config.ts ./
COPY public/ public/
COPY src/ src/
ARG SCRAMBLER_MODE=production
ARG VITE_COGNITO_ORIGIN
ARG VITE_COGNITO_CLIENT_ID
RUN npm run build -- --mode "$SCRAMBLER_MODE"

FROM python:3.14-slim
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    DATABASE_URL=sqlite:////data/scrambler.db
COPY backend/requirements.txt .
RUN python -m pip install --no-cache-dir -r requirements.txt \
    && mkdir /data && chown 10001:10001 /data
COPY backend/app/ app/
COPY --from=frontend /build/dist/ /srv/web/
USER 10001:10001
EXPOSE 8000
HEALTHCHECK --interval=30s --start-period=20s --start-interval=2s --timeout=5s --retries=3 \
    CMD ["python", "-c", "from urllib.request import urlopen; urlopen('http://127.0.0.1:8000/', timeout=3).close()"]
CMD ["sh", "-c", "python -m app.database && exec python -m uvicorn app.web:app --no-access-log --host 0.0.0.0 --port 8000"]
