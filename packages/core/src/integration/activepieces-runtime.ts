export * as ActivepiecesRuntime from "./activepieces-runtime.js"

import crypto from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { z } from "zod"
import { Global } from "@opencode/util/global"

export const VERSION = "0.95.0"
export const DEFAULT_PORT = 49377
export const directory = (data = Global.Path.data) => path.join(data, "apps", "activepieces")
export const secretsFile = (data = Global.Path.data) => path.join(directory(data), "secrets.json")

const configuration = z.object({
  port: z.number().int().min(1024).max(65535),
  engine: z.enum(["podman", "docker"]),
  encryptionKey: z.string().min(32),
  jwtSecret: z.string().min(32),
  postgresPassword: z.string().min(32),
  email: z.string(),
  password: z.string().min(32),
})

export interface Status {
  readonly installed: boolean
  readonly running: boolean
  readonly origin: string
  readonly port: number
  readonly version: string
  readonly dataDir: string
  readonly installDir: string
  readonly systemdUnit?: string
  readonly error?: string
}

export async function secrets(data = Global.Path.data) {
  return configuration.parse(await Bun.file(secretsFile(data)).json())
}

export async function install(data = Global.Path.data) {
  const dir = directory(data)
  await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  const config = await Bun.file(secretsFile(data)).exists()
    ? await secrets(data)
    : configuration.parse({
        port: DEFAULT_PORT,
        engine: Bun.which("podman") ? "podman" : "docker",
        encryptionKey: crypto.randomBytes(16).toString("hex"),
        jwtSecret: crypto.randomBytes(32).toString("hex"),
        postgresPassword: crypto.randomBytes(32).toString("hex"),
        email: "opencode-local@example.invalid",
        password: crypto.randomBytes(32).toString("hex"),
      })
  await Bun.write(secretsFile(data), JSON.stringify(config, null, 2), { mode: 0o600 })
  await fs.chmod(secretsFile(data), 0o600)
  await Bun.write(path.join(dir, ".env"), [
    `AP_ENCRYPTION_KEY=${config.encryptionKey}`,
    `AP_JWT_SECRET=${config.jwtSecret}`,
    `AP_POSTGRES_PASSWORD=${config.postgresPassword}`,
    "AP_POSTGRES_DATABASE=activepieces",
    "AP_POSTGRES_HOST=postgres",
    "AP_POSTGRES_PORT=5432",
    "AP_POSTGRES_USERNAME=activepieces",
    "AP_REDIS_HOST=redis",
    "AP_REDIS_PORT=6379",
    "AP_DB_TYPE=POSTGRES",
    "AP_REDIS_TYPE=STANDALONE",
    "AP_EDITION=ce",
    "AP_ENVIRONMENT=prod",
    `AP_FRONTEND_URL=http://localhost:${config.port}`,
    "AP_EXECUTION_MODE=SANDBOX_CODE_ONLY",
    "AP_CONTAINER_TYPE=WORKER_AND_APP",
    "AP_WORKER_CONCURRENCY=5",
    "AP_TELEMETRY_ENABLED=false",
    "AP_TOOL_SEARCH_ENABLED=false",
    "AP_ENGINE_EXECUTABLE_PATH=dist/packages/engine/main.js",
    "",
  ].join("\n"), { mode: 0o600 })
  await fs.chmod(path.join(dir, ".env"), 0o600)
  // Activepieces drops the port from the request host, so its MCP OAuth links point at port 80; this proxy hands it the
  // real host:port in X-Forwarded-Host, which it honours. Upgrade: drop it once upstream keeps the port.
  await Bun.write(path.join(dir, "proxy.conf"), `map $http_upgrade $connection_upgrade { default upgrade; '' close; }
server {
  listen 8080;
  location / {
    proxy_pass http://app:80;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_buffering off;
    proxy_read_timeout 3600s;
    client_max_body_size 50m;
  }
}
`)
  await Bun.write(path.join(dir, "compose.yaml"), `services:
  proxy:
    image: docker.io/library/nginx:1.27-alpine
    restart: unless-stopped
    ports:
      - "127.0.0.1:${config.port}:8080"
    volumes:
      - ./proxy.conf:/etc/nginx/conf.d/default.conf:ro
    depends_on:
      - app
  app:
    image: ghcr.io/activepieces/activepieces:${VERSION}
    restart: unless-stopped
    env_file: .env
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    volumes:
      - cache:/usr/src/app/cache
  postgres:
    image: docker.io/pgvector/pgvector:0.8.0-pg14
    restart: unless-stopped
    environment:
      POSTGRES_USER: activepieces
      POSTGRES_DB: activepieces
      POSTGRES_PASSWORD: \${AP_POSTGRES_PASSWORD}
    volumes:
      - postgres:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U activepieces -d activepieces"]
      interval: 5s
      timeout: 5s
      retries: 12
  redis:
    image: docker.io/library/redis:7.4.7-alpine
    restart: unless-stopped
    volumes:
      - redis:/data
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 5s
      timeout: 5s
      retries: 12
volumes:
  postgres:
  redis:
  cache:
`)
  return config
}

/** Runs `compose up -d` (idempotent: it also applies a changed compose file). Returns an error message, or nothing. */
export async function up(data = Global.Path.data) {
  const config = await secrets(data)
  const engine = Bun.which(config.engine)
  if (!engine) return `${config.engine} is required to start Activepieces.`
  const log = await fs.open(path.join(directory(data), "runtime.log"), "a", 0o600)
  const proc = Bun.spawn([engine, "compose", "-p", "opencode-activepieces", "-f", path.join(directory(data), "compose.yaml"), "up", "-d"], { env: process.env, cwd: directory(data), stdout: log.fd, stderr: log.fd, stdin: "ignore" })
  const code = await proc.exited
  await log.close()
  return code === 0 ? undefined : `Activepieces startup failed; see ${path.join(directory(data), "runtime.log")}.`
}

export async function health(origin: string) {
  return fetch(`${origin}/api/v1/health`, { signal: AbortSignal.timeout(2500) }).then((response) => response.ok).catch(() => false)
}

export async function status(data = Global.Path.data): Promise<Status> {
  const installed = await Bun.file(path.join(directory(data), "compose.yaml")).exists()
  const config = installed ? await secrets(data) : undefined
  const port = config?.port ?? DEFAULT_PORT
  const origin = `http://localhost:${port}`
  return { installed, running: installed && await health(origin), port, origin, version: VERSION, dataDir: directory(data), installDir: directory(data) }
}

const inflight = new Map<string, Promise<Status>>()

export function ensureRunning(data = Global.Path.data): Promise<Status> {
  const pending = inflight.get(data)
  if (pending) return pending
  const task = start(data).finally(() => inflight.delete(data))
  inflight.set(data, task)
  return task
}

async function start(data: string): Promise<Status> {
  const current = await status(data)
  if (current.running) return current
  if (!current.installed) return { ...current, error: "Install the local gateway with bun script/activepieces.ts install." }
  const failed = await up(data)
  if (failed) return { ...current, error: failed }
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    if (await health(current.origin)) return { ...current, running: true }
    await Bun.sleep(500)
  }
  return { ...current, error: "Activepieces is starting. Refresh Apps to check its health." }
}
