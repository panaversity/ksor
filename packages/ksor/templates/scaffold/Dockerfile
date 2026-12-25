# The MCP door, as an ordinary container.
#
# Nothing here names a host. It installs the pinned `@panaversity/ksor` from
# package.json, listens on $PORT, and runs `ksor serve` — which is all Cloud Run,
# Fly, Render, ECS, Kubernetes or a plain VPS asks for. `vercel.json` points AT
# this file rather than replacing it, so the artifact stays portable and the host
# stays a choice.
#
# Build it from the project's root, and run it anywhere:
#   docker build -t my-record .
#   docker run --rm -p 8080:80 --env-file .env -e KSOR_AUTH=disabled-public my-record
#
# The -e is not optional. ENV PORT below makes this a PUBLIC bind (0.0.0.0), and
# the KSOR_AUTH=disabled-local a local .env carries refuses there on purpose —
# see the CMD comment. Keep the deliberate value on the command, not in .env.
# Two more things a local .env can carry that are wrong in here: `localhost` in
# KSOR_DB_URL is this container and not your machine, and KSOR_MCP_PORT wins over
# PORT, so add `-e KSOR_MCP_PORT=80` if you set it. And a group in KSOR_AUDIENCE is
# refused on a server open to everyone: add `-e KSOR_AUDIENCE=public` to try it.
#
# This image serves; it does not publish. `ksor ingest` is a write plane that
# runs from CI or your machine against the same database — see the deployment
# guide in node_modules/@panaversity/ksor/docs/deploying.md.

FROM node:24-alpine

WORKDIR /app

# Only what the install reads, so this layer caches until one of them changes.
# A `*` marks a file your project may not have: npm, pnpm and bun keep their own.
COPY package.json .npmrc* package-lock.json* pnpm-lock.yaml* pnpm-workspace.yaml* bun.lock* ./

# With a lock file, exactly the versions in it, or the build stops. Commit the
# one your first install writes: without it, each build takes the newest versions
# package.json allows.
RUN if [ -f package-lock.json ]; then \
      npm ci --omit=dev --no-audit --no-fund; \
    elif grep -qs "@panaversity/ksor" pnpm-lock.yaml; then \
      npm install --global "$(node -p 'require("./package.json").packageManager')" && \
      pnpm install --prod --frozen-lockfile; \
    elif [ -f bun.lock ]; then \
      npx --yes bun install --production --frozen-lockfile; \
    else \
      npm install --omit=dev --no-audit --no-fund; \
    fi && rm -rf /root/.npm /root/.cache /root/.local

# The record's identity and configuration, and this door's own MCP registration.
#
# NAMED, not `COPY . ./`. A .dockerignore is not honoured by every builder —
# Vercel's is not, and `COPY . ./` there swept in node_modules and the built
# site, producing a registry push rejected as PAYLOAD_TOO_LARGE (found live).
# Naming what enters the image is the only form that is portable across build
# hosts. The risk of naming things is forgetting one; that is covered by a test
# which boots the built image and asserts it serves the tools this file names.
COPY instance.md ./
COPY system/gateways/ ./system/gateways/

# Most container hosts inject PORT; 80 is a sane default when nothing does.
ENV PORT=80
EXPOSE 80

# An ordinary user, not root: the server only reads. Docker lets one listen on
# port 80. If your host does not, set PORT=8080 there.
USER node

# `ksor serve` refuses to boot unauthenticated on a public bind. That posture
# belongs to the record, not to the host, so it travels inside the image.
CMD ["node_modules/.bin/ksor", "serve", "--instance", "instance.md"]
