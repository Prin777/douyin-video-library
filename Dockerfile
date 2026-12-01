ARG NODE_IMAGE=node:22-bookworm-slim
FROM ${NODE_IMAGE} AS frontend-build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY frontend/ ./frontend/
RUN npm run build

FROM ${NODE_IMAGE}

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg git python3-venv \
    && python3 -m venv /opt/douyin \
    && /opt/douyin/bin/pip install --no-cache-dir \
        'git+https://github.com/SolitudeSailor/douyin-download.git@d925f8455435ddac7d7361465dc123e1894da8fb' \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node /data/videos /data/douyin /data/auth

WORKDIR /app
COPY auth.js server.js profile-url.js index.html sync.js organize.py douyin-login.py ./
COPY --from=frontend-build /app/dist ./dist

ENV AUTH_ORIGIN=https://morris-pan.online \
    AUTH_PUBLIC_HTTP_ORIGIN=http://morris-pan.online:58080 \
    AUTH_LAN_ORIGIN=http://192.168.110.11:58080 \
    AUTH_FILE=/data/auth/state.json \
    HOST=0.0.0.0 \
    PORT=8080 \
    VIDEO_DIR=/data/videos \
    DOUYIN_DATA_DIR=/data/douyin \
    DOUYIN_PYTHON=/opt/douyin/bin/python

USER node
EXPOSE 8080
CMD ["node", "server.js"]
