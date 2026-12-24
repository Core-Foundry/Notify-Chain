# Dashboard Configuration Reference

Central reference for configuring the NotifyChain dashboard (`dashboard/`, Vite + React).

Vite inlines configuration **at build time** into the browser bundle. Only variables prefixed with `VITE_` are exposed (`envPrefix: 'VITE_'` in [`dashboard/vite.config.ts`](../dashboard/vite.config.ts)). Changing a value requires restarting `vite` (dev) or rebuilding (production). **Never put secrets in `VITE_*` variables** — they are readable by every visitor.

Template: [`dashboard/.env.example`](../dashboard/.env.example). Copy to `dashboard/.env` (or `.env.local`) and edit.

## 1. Environment variables

| Variable | Required | Default | Format | Used by |
|----------|----------|---------|--------|---------|
| `VITE_EVENTS_API_URL` | Recommended | `http://localhost:8787/api/events` (Event Explorer); `http://localhost:8787` in [`config/eventsApiUrl.ts`](../dashboard/src/config/eventsApiUrl.ts) | Absolute URL of the listener events endpoint, ending in `/api/events` | Event polling; base for derived health URLs |
| `VITE_API_URL` | No | `http://localhost:3000/api` | Absolute URL including the `/api` prefix | Template management ([`services/templatesApi.ts`](../dashboard/src/services/templatesApi.ts)) |
| `VITE_INDEXING_HEALTH_URL` | No | Derived: `VITE_EVENTS_API_URL` with `/api/events` → `/health/indexing` | Absolute URL | Indexing health indicator |
| `VITE_NOTIFICATION_HEALTH_URL` | No | Derived: `/api/events` → `/health/notifications` | Absolute URL | Notification health indicator |
| `VITE_NETWORK_HEALTH_URL` | No | Derived from `VITE_EVENTS_API_URL` | Absolute URL | Network health indicator |
| `VITE_STELLAR_NETWORK` | No | `TESTNET` | `TESTNET` \| `PUBLIC` | Wallet context, transaction trace (Horizon) lookups |
| `VITE_ENV` | No | unset | Free text: `development` \| `staging` \| `production` | Labelling only |

Notes:
- The two `VITE_EVENTS_API_URL` defaults differ by module; always set it explicitly outside local development.
- `VITE_API_URL` and `VITE_EVENTS_API_URL` may point to different origins; the listener must allow the dashboard origin via CORS (see [CORS_CONFIGURATION_VALIDATION.md](CORS_CONFIGURATION_VALIDATION.md)).
- Derived health URLs only work if `VITE_EVENTS_API_URL` contains `/api/events`; otherwise set the health URLs explicitly.

## 2. Runtime (browser) settings

Not environment variables; stored in `localStorage` per browser:

| Key | Default | Description |
|-----|---------|-------------|
| `notify-chain:active-rpc-url` | `https://soroban-testnet.stellar.org:443` | Active Soroban RPC endpoint ([`config/rpcConfig.ts`](../dashboard/src/config/rpcConfig.ts)); falls back to the default when unset or storage is unavailable |

Dashboard preferences (layout, filters) are persisted by [`utils/dashboardPreferences.ts`](../dashboard/src/utils/dashboardPreferences.ts) and are user-level, not deploy-level.

## 3. Environment-specific examples

**Local development** (`dashboard/.env`)
```env
VITE_EVENTS_API_URL=http://localhost:8787/api/events
VITE_STELLAR_NETWORK=TESTNET
VITE_ENV=development
```

**Staging** (`dashboard/.env.staging`, as checked in)
```env
VITE_API_URL=http://localhost:3000
VITE_ENV=staging
```
Replace the host with your staging listener, e.g.
```env
VITE_EVENTS_API_URL=https://listener.staging.example.com/api/events
VITE_API_URL=https://listener.staging.example.com/api
VITE_STELLAR_NETWORK=TESTNET
VITE_ENV=staging
```

**Production**
```env
VITE_EVENTS_API_URL=https://listener.example.com/api/events
VITE_API_URL=https://listener.example.com/api
VITE_STELLAR_NETWORK=PUBLIC
VITE_ENV=production
```
Build with `vite build --mode staging` to load `.env.staging`.

## 4. Unsupported / unavailable settings

- **Secrets or API keys** in `VITE_*` variables — unsupported (exposed to the browser).
- **Variables without the `VITE_` prefix** (e.g. `EVENTS_API_URL`) — not exposed; silently `undefined`.
- **Runtime changes to env vars** after build — not supported; rebuild required.
- **`VITE_STELLAR_NETWORK` values other than `TESTNET`/`PUBLIC`** (e.g. `FUTURENET`, `LOCAL`) — not supported by trace lookups.
- **Environment-variable RPC URL** — the Soroban RPC endpoint is selected via localStorage, not a `VITE_` variable.
- **Multiple listener backends / failover lists** — a single URL per variable only.
- Listener-side variables (ports, DB, providers) are not dashboard settings; see [ENVIRONMENT_VARIABLES_AND_SECRETS.md](../ENVIRONMENT_VARIABLES_AND_SECRETS.md).
