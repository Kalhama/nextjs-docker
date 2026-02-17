# Next.js in Docker — Environment-Agnostic Builds

Next.js loads `.env` files during `npm run build` and uses those variables to statically generate pages. This means your Docker image becomes tied to a specific environment — you'd need separate builds for staging vs production.

This breaks a core Docker principle: **build once, run anywhere.**

## The Solution

1. Build with **no `.env` file and no build args** — the image knows nothing about any environment
2. Mark pages that use env vars as `force-dynamic` — they are server-rendered at **runtime**, not build time
3. Validate env vars at runtime with **zod** — via a lazy `env()` function (not top-level, which would crash the build)
4. Pass environment variables at **run time** via `docker run --env-file .env`

## Setup

### `next.config.ts`

```ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
};

export default nextConfig;
```

`output: 'standalone'` traces only the files needed at runtime, producing a `server.js` you run with `node server.js`.

### `src/env.ts` — validated, lazy env access

```ts
import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string(),
  API_KEY: z.string(),
  // ...
});

export function env() {
  return envSchema.parse(process.env);
}
```

This **must** be a function, not a top-level `envSchema.parse(...)`. Next.js evaluates module-level code at build time even for `force-dynamic` pages — a top-level parse would crash the Docker build since no env vars are present.

### `src/app/page.tsx` — using env at runtime

```tsx
import { env } from "@/env";

export const dynamic = "force-dynamic";

export default function Home() {
  return <h1>{env().APP_NAME}</h1>;
}
```

`force-dynamic` is required for non-parameterized pages that use env vars. Without it, Next.js pre-renders the page at build time, where env vars don't exist.

> **Why not ISR (`revalidate = false`)?** For non-parameterized routes like `/`, `revalidate` does not skip build-time rendering — the page is still statically generated during `next build`. The ISR pattern with `generateStaticParams() => []` only works for parameterized routes like `[slug]`.

### `Dockerfile`

```dockerfile
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:20-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# NO .env, NO build args
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
EXPOSE 3000
CMD ["node", "server.js"]
```

### `.dockerignore`

```
.env
.env.*
node_modules
.next
.git
```

### Run

```bash
# Same image, different environments
docker run --env-file .env.staging  -p 3000:3000 my-app
docker run --env-file .env.production -p 3000:3000 my-app
```

## ESLint Rules

Two rules prevent accidentally baking env vars into the build.

### Rule 1: Ban `process.env` outside of `env.ts`

Uses the built-in `no-restricted-syntax` rule. Add to your `eslint.config.mjs`:

```js
{
  files: ["**/*.{ts,tsx}"],
  ignores: ["src/env.ts"],
  rules: {
    "no-restricted-syntax": [
      "error",
      {
        selector:
          "MemberExpression[object.object.name='process'][object.property.name='env']",
        message: "Use env() from '@/env' instead of process.env directly.",
      },
    ],
  },
},
```

### Rule 2: Require rendering strategy on pages

A custom rule ([`eslint-rules/require-rendering-strategy.js`](eslint-rules/require-rendering-strategy.js)) that enforces:

1. Every `page.tsx` must export `dynamic` or `revalidate`
2. Pages that import `@/env` must use `dynamic = "force-dynamic"` (not just `revalidate`)

Add to your `eslint.config.mjs`:

```js
import requireRenderingStrategy from "./eslint-rules/require-rendering-strategy.js";

// inside defineConfig([...])
{
  files: ["**/page.{ts,tsx}"],
  plugins: {
    docker: {
      rules: {
        "require-rendering-strategy": requireRenderingStrategy,
      },
    },
  },
  rules: {
    "docker/require-rendering-strategy": "error",
  },
},
```

### What the rules catch

```tsx
// ERROR: process.env used directly
export default function Page() {
  return <div>{process.env.APP_NAME}</div>;
}

// ERROR: uses env() but only has revalidate (won't prevent build-time rendering)
import { env } from "@/env";
export const revalidate = false;
export default function Page() {
  return <div>{env().APP_NAME}</div>;
}

// ERROR: no rendering strategy declared
export default function Page() {
  return <div>hello</div>;
}

// OK: uses env() with force-dynamic
import { env } from "@/env";
export const dynamic = "force-dynamic";
export default function Page() {
  return <div>{env().APP_NAME}</div>;
}

// OK: static page with revalidate (no env dependency)
export const revalidate = 3600;
export default function Page() {
  return <div>hello</div>;
}
```

## Quick Reference

| Setting | What it does |
|---|---|
| `output: 'standalone'` | Minimal self-contained build for Docker |
| `dynamic = 'force-dynamic'` | Never pre-render, always server-render at runtime |
| `env()` as a function | Lazy validation — doesn't crash at build time |
| `.dockerignore` with `.env` | Prevents env files from entering the image |
