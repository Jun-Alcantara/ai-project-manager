# AGENTS.md

> See also: [DESIGN.md](./DESIGN.md) — component design workflow. Always check `/component-showcase` before building new UI.

## Repo layout
Multi-app repo, no root manifest/workspace tooling. Each app is standalone — run commands **inside** the app dir, not root. Not a git repo yet.

```
aiproject-manager/
├─ frontend/   Next.js web app (port 3000)
├─ backend/    NestJS API (port 3001)
├─ AGENTS.md
└─ DESIGN.md
```

### `frontend/src/`
```
app/
  layout.tsx                Root layout — wraps app in AuthProvider, sets <body suppressHydrationWarning>
  globals.css               Tailwind + HeroUI CSS setup (import order matters, see below)
  login/ · register/        Auth pages (public)
  (dashboard)/              Route group behind auth (layout.tsx redirects to /login if no user)
    layout.tsx              Sidebar nav + auth guard
    page.tsx                Dashboard home
    repositories/page.tsx   GitHub accounts + repos UI
  component-showcase/       Living UI reference — CHECK BEFORE building new UI (see DESIGN.md)
components/                 Shared components (theme-toggle, password-strength, showcase sections)
contexts/auth-context.tsx   useAuth() — JWT in localStorage("auth_token"), user in "auth_user"
lib/api.ts                  Single API client — all backend calls go through here
```

### `backend/src/` (NestJS, feature-module per folder)
```
main.ts            Bootstrap — CORS (FRONTEND_URL), global ValidationPipe, listens on PORT ?? 3001
app.module.ts      Root module — ConfigModule + TypeORM (postgres, synchronize: true in dev)
auth/              register/login → JWT. jwt.strategy.ts + jwt-auth.guard.ts protect routes. dto/ for validation
users/             UsersService (user lookup/creation)
github/            OAuth + PAT linking, token encryption (AES-256-GCM), repo sync via octokit
repositories/      Repository query service
entities/          TypeORM entities: user, github-account, repository (+ index.ts barrel)
```

## How frontend & backend connect
- Frontend talks to backend **only** through `frontend/src/lib/api.ts`. Base URL from `NEXT_PUBLIC_API_URL` (`frontend/.env.local`, default `http://localhost:3001`). Add new endpoints there, not ad-hoc `fetch`.
- **Auth:** login/register return a JWT; `api.ts` stores it in `localStorage("auth_token")` and sends `Authorization: Bearer <token>`. On `401` it clears storage and redirects to `/login`. Backend validates via `JwtAuthGuard` + `jwt.strategy.ts`.
- **CORS:** backend allows `FRONTEND_URL` (default `http://localhost:3000`) with credentials.
- **GitHub OAuth redirect flow:** browser navigates to `${API_BASE}/api/auth/github` (full-page, not fetch); backend redirects to GitHub, handles the callback, then redirects back to `/repositories?connected=true` (or `?error=`).
- **DB:** TypeORM with `synchronize: true` in dev — entity changes auto-apply on backend restart (watch mode restarts on save). No migrations.

## Tech stack
- **Frontend:** Next.js 16 (App Router, Turbopack) · React 19 · TypeScript · Tailwind CSS v4 · HeroUI v3. `src/` dir, import alias `@/*`.
- **Backend:** NestJS 11 · TypeScript · TypeORM · PostgreSQL · Passport JWT · octokit.

## Commands (run inside the app dir)
### `frontend/`
- `npm run dev` — dev server (Turbopack)
- `npm run build` — prod build; also runs TypeScript typecheck (no standalone typecheck script)
- `npm run lint` — ESLint (`eslint-config-next`)
- No test runner configured. Do not assume one exists; add + document it before writing tests.

### `backend/`
- `npm run start:dev` — dev server, watch mode (auto-restart, re-runs TypeORM sync)
- `npm run build` — `nest build` (also typechecks)
- `npm run lint` — ESLint (auto-fix)
- `npm run test` — Jest (unit); `npm run test:e2e` for e2e. Requires a running PostgreSQL.

## HeroUI v3 (NOT v2 / NextUI — patterns differ)
- No `<Provider>` wrapper needed; it is Tailwind-native, no CSS-in-JS.
- Setup is CSS-only in `src/app/globals.css`: `@import "@heroui/styles";` must come **immediately after** `@import "tailwindcss";` (order matters).
- Compound components: `Card.Header`, `Card.Title`, `Card.Content`, etc.
- `Button` uses a single `variant` prop (`primary` | `secondary` | `tertiary` | `outline` | `ghost` | `danger` | `danger-soft`) — there is **no** `color` prop.
- Theming is class-driven (`.dark` / `[data-theme]`), applied via CSS only.

## Gotchas
- `<body>` in `src/app/layout.tsx` has `suppressHydrationWarning` to absorb browser-extension attribute injection. Keep it.
