# syntax=docker/dockerfile:1

# ---- deps: install everything, including dev deps needed to compile ----
FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ---- build: compile TypeScript to dist/ ----
FROM node:22-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ---- prod-deps: reinstall without dev deps, on top of a clean tree ----
FROM node:22-slim AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# ---- runtime ----
FROM node:22-slim AS runtime
ENV NODE_ENV=production

# git is a hard runtime dependency: ProjectsService shells out to `git clone`
# for project workspaces (backend/src/projects/clone.service.ts).
# ca-certificates is needed for HTTPS clones and outbound API calls.
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./

# Render mounts its persistent disk at /data; these are the fallback paths so
# the image also runs standalone. Owned by `node` because we drop privileges
# below.
#
# Workspaces genuinely need the disk. UPLOADS_DIR is only the fallback for when
# S3_BUCKET is unset — with a bucket configured, attachments never touch disk.
RUN mkdir -p /data/uploads /data/workspaces && chown -R node:node /data
ENV UPLOADS_DIR=/data/uploads
ENV WORKSPACE_ROOT=/data/workspaces

USER node

# Render injects PORT; main.ts falls back to 3001 when it is unset.
EXPOSE 3001
CMD ["node", "dist/main"]
