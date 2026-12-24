# Frontend State Management Conventions (#1399)

> **Audience**: Frontend contributors adding features to either the `dashboard/`
> or `frontend/` applications.  Read this alongside
> [`FRONTEND_ARCHITECTURE.md`](FRONTEND_ARCHITECTURE.md) (component and routing
> reference) and [`FRONTEND_CODING_STANDARDS.md`](FRONTEND_CODING_STANDARDS.md)
> (naming and style rules).

---

## Table of Contents

1. [Overview](#1-overview)
2. [State Layers and When to Use Each](#2-state-layers-and-when-to-use-each)
3. [Zustand Stores](#3-zustand-stores)
   - [Dashboard stores](#31-dashboard-stores)
   - [Frontend stores](#32-frontend-stores)
   - [Writing a new store](#33-writing-a-new-store)
4. [React Context](#4-react-context)
5. [Component-local and Hook-local State](#5-component-local-and-hook-local-state)
6. [API Data Flow](#6-api-data-flow)
   - [Service layer](#61-service-layer)
   - [CSRF protection for mutations](#62-csrf-protection-for-mutations)
   - [SSE live feed](#63-sse-live-feed)
   - [End-to-end flow diagram](#64-end-to-end-flow-diagram)
7. [Custom Hooks and Selectors](#7-custom-hooks-and-selectors)
8. [Discriminated Union State Pattern](#8-discriminated-union-state-pattern)
9. [Optimistic Updates](#9-optimistic-updates)
10. [localStorage Persistence Rules](#10-localstorage-persistence-rules)
11. [Component State Responsibilities by Layer](#11-component-state-responsibilities-by-layer)
12. [Decision Checklist](#12-decision-checklist)

---

## 1. Overview

Both frontend applications use **Zustand** as their only global state library.
There is no Redux, MobX, or React Query anywhere in the codebase.  The state
strategy breaks down into four layers, each with a clear scope:

| Layer | Mechanism | Scope |
|---|---|---|
| Global shared state | Zustand store | Across pages and components |
| Transient UI notifications | React Context + `useReducer` | App-wide toast queue |
| View-specific server data | Custom hook + `useState` | Single page or feature |
| Ephemeral UI state | `useState` in the component | Within one render tree |

Apply the layers in that order: reach for `useState` first, escalate only when
state genuinely needs to be shared or outlive a component unmount.

---

## 2. State Layers and When to Use Each

### Use a Zustand store when

- More than one page or component reads the same slice of state.
- State must survive a component unmounting (e.g., cached events, wallet
  address, user timezone).
- State needs to be persisted to `localStorage` across page reloads.

### Use React Context when

- State is app-wide but represents a short-lived queue or broadcast channel
  (e.g., toast notifications).
- Consumers are many but the write path is narrow.
- `useReducer` models the transitions clearly (ADD / REMOVE actions).

### Use hook-local `useState` when

- Data is fetched and displayed only by a single page (e.g., webhook delivery
  history on `WebhookDashboardPage`, notification KPIs on
  `NotificationTimelineView`).
- No other component will ever read this data.
- Keeping it out of a shared store reduces unnecessary re-renders across the
  app.

### Use component `useState` when

- State is purely presentational: drawer open/closed, modal visibility,
  clipboard feedback, hover states.
- The value is never read outside the component that owns it.

---

## 3. Zustand Stores

### 3.1 Dashboard Stores

All dashboard stores live in `dashboard/src/store/`.

#### `useEventStore` (`eventStore.ts`)

The central data hub for the Event Explorer and related components.

```ts
// Key state shape (abbreviated)
interface EventState {
  events: BlockchainEvent[];          // deduplicated by eventId
  filters: EventFilters;              // search, contractAddress, eventType,
                                      // category, status, dateFrom, dateTo,
                                      // txHash, sortBy, topics[]
  isLoading: boolean;
  error: string | null;
  lastFetchedAt: number;              // Unix ms — drives cache invalidation
  lastSuccessfulSyncAt: number | null;
  lastSyncFailureAt: number | null;
  lastSyncError: string | null;
  selectedEventIds: string[];         // side-by-side comparison selection
}
```

Key mutations and their contract:

| Mutation | Behaviour |
|---|---|
| `setEvents(events)` | Replaces the full list; deduplicates by `eventId` |
| `appendEvents(events)` | Merges new events from the SSE feed; deduplicates |
| `updateEventStatus(id, status)` | Patches a single event's `notificationStatus` in-place |
| `markSyncSuccess()` | Updates `lastSuccessfulSyncAt` |
| `markSyncFailure(error)` | Stores `lastSyncError` and `lastSyncFailureAt` |
| `setSearch(q)`, `setContractFilter(addr)`, … | Single-field filter setters |
| `addTopicFilter(t)` / `removeTopicFilter(t)` | Manages the topics array |
| `toggleEventSelection(id)` / `clearEventSelection()` | Manages comparison selection |

Both `setEvents` and `appendEvents` run all incoming events through
`dedupeEventsById()` before writing to the store, so callers never need to
deduplicate manually.

**Do not** call `setEvents` on every SSE message — use `appendEvents` for
incremental updates so existing data is not discarded.

---

#### `useWalletStore` (`walletStore.ts`)

```ts
interface WalletState {
  address: string | null;   // null = disconnected
  isConnecting: boolean;
  isReconnecting: boolean;
  error: string | null;
}
```

The store bootstraps `address` from `localStorage` on creation so the wallet
appears connected immediately after a page reload without a network round-trip.

**Security rule**: the store's `isSensitiveStorageKey` guard prevents any read
or write to keys matching `/(?:token|secret|api[_-]?key|password|credential|auth|nck)/i`.
Never store tokens or credentials in `localStorage` — the store will reject
them.  Call `clearSession()` only on explicit user disconnect; do not call it
on network errors.

---

#### `useTimezoneStore` (`timezoneStore.ts`)

```ts
interface TimezoneState {
  preference: TimezonePreference; // 'local' | 'utc' | 'custom'
  timeZone: string | undefined;   // IANA tz string, e.g. 'America/New_York'
  locale: string;                 // BCP 47, e.g. 'en-US'
}
```

Two export forms are provided — choose the right one to avoid unnecessary
re-renders:

```ts
// In a component — subscribes reactively, re-renders on change
const tz = useActiveTimeZone();
const locale = useActiveLocale();

// In a pure utility or service function — reads without subscribing
const tz = getActiveTimeZone();
const locale = getActiveLocale();
```

---

#### `useRpcBenchmarkStore` (`rpcBenchmarkStore.ts`)

Holds latency samples for the RPC benchmark page.  This store is
self-contained: `runTests()` triggers the async benchmark internally and writes
results back via `set` — the page component only calls `runTests()` and reads
`results` and `isRunning`.

---

### 3.2 Frontend Stores

#### `useSavedFilters` (`frontend/src/stores/useSavedFilters.ts`)

Uses Zustand v4 `create` with the built-in `persist` middleware, writing to
`localStorage` under `notify-chain-saved-filters`.

```ts
interface SavedFiltersState {
  filters: NotificationFilter[];
  saveFilter: (name: string, query: Record<string, unknown>) => NotificationFilter;
  deleteFilter: (id: string) => void;
  renameFilter: (id: string, name: string) => void;
  getFilter: (id: string) => NotificationFilter | undefined;
}
```

`saveFilter` applies an **optimistic update** (writes to the store immediately
and returns the saved filter) with no server confirmation step, because saved
filters are purely client-side.

---

### 3.3 Writing a New Store

```ts
// dashboard/src/store/myFeatureStore.ts
import { create } from 'zustand';

interface MyFeatureState {
  items: MyFeatureItem[];
  isLoading: boolean;
  error: string | null;
  // Actions are part of the same interface
  setItems: (items: MyFeatureItem[]) => void;
  setLoading: (v: boolean) => void;
  setError: (err: string | null) => void;
}

export const useMyFeatureStore = create<MyFeatureState>((set) => ({
  items: [],
  isLoading: false,
  error: null,
  setItems: (items) => set({ items }),
  setLoading: (isLoading) => set({ isLoading }),
  setError: (error) => set({ error }),
}));
```

Rules:
- **One concern per store.** Do not add unrelated state to an existing store
  just because it is convenient.
- **Actions live in the store**, not in components or hooks.  Components call
  store actions; they do not call `set` directly.
- **Selector functions** for derived or filtered slices belong in the store
  file or in a companion `hooks/use<Feature>Selectors.ts` file.  Export them
  as plain functions, not hooks, so they can be tested without rendering.

---

## 4. React Context

The dashboard uses `ToastContext` for the global toast notification queue.
This is the only React Context provider in the application.

```ts
// dashboard/src/context/ToastContext.tsx

type ToastVariant = 'success' | 'error' | 'info' | 'warning';

interface Toast {
  id: string;
  message: string;
  variant: ToastVariant;
  duration: number;
}
```

The context uses `useReducer` with two actions (`ADD_TOAST` / `REMOVE_TOAST`).
Auto-dismiss timers are stored in a `useRef<Map<string, ReturnType<typeof setTimeout>>>` 
so they can be cancelled on unmount without leaking.

**Using toasts in a component:**

```tsx
import { useToast } from '../context/ToastContext';

function MyComponent() {
  const { showSuccess, showError, showWarning, showInfo } = useToast();

  const handleSave = async () => {
    try {
      await saveData();
      showSuccess('Changes saved.');
    } catch (err) {
      showError('Save failed. Please try again.');
    }
  };
}
```

**Do not create a new React Context** to share state between components.
If state needs to be shared, use a Zustand store instead.  Context is reserved
for the toast queue pattern where broadcast semantics and `useReducer` model
the problem better than a Zustand store would.

---

## 5. Component-local and Hook-local State

### UI state directly in a component

```tsx
function NotificationDetailsDrawer({ eventId }: Props) {
  // Drawer open state — only this component cares
  const [isOpen, setIsOpen] = useState(false);
  // Tab within the drawer — only this component cares
  const [activeTab, setActiveTab] = useState<'details' | 'history'>('details');
  // ...
}
```

### View-specific server data in a custom hook

When a page fetches data that no other page needs, keep all async state inside
a custom hook rather than creating a Zustand store:

```ts
// dashboard/src/hooks/useNotificationSummary.ts (simplified)
export function useNotificationSummary(apiUrl: string, pollIntervalMs = 5_000) {
  const [summary, setSummary] = useState<NotificationSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    async function load() {
      try {
        const data = await fetchNotificationSummary(apiUrl, controller.signal);
        if (!cancelled) {
          setSummary(data);
          setLastRefreshedAt(new Date());
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          // Fall back to mock data so the UI stays usable during outages
          setSummary(generateMockNotificationSummary());
          setError(String(err));
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    load();
    const id = setInterval(load, pollIntervalMs);
    // Re-fetch when the user returns to the tab
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      controller.abort();
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [apiUrl, pollIntervalMs]);

  return { summary, isLoading, error, lastRefreshedAt };
}
```

The pattern above has three invariants:
1. The `AbortController` is always cancelled on unmount.
2. `cancelled` is checked before every state write so stale responses from an
   unmounted component never trigger a React warning.
3. A mock/fallback is always available so the page renders something useful
   even when the API is down.

---

## 6. API Data Flow

### 6.1 Service Layer

Components never call `fetch` directly.  Every HTTP call goes through a typed
service module in `dashboard/src/services/`.

**Standard read pattern:**

```ts
// dashboard/src/services/myFeatureApi.ts
import { getEventsApiBaseUrl } from '../config/eventsApiUrl';
import { fetchWithTimeout } from './eventsApi';

export interface MyFeatureResponse {
  items: MyFeatureItem[];
  total: number;
}

export async function fetchMyFeature(params: MyFeatureParams): Promise<MyFeatureResponse> {
  const BASE_URL = getEventsApiBaseUrl();
  const url = new URL(`${BASE_URL}/api/my-feature`);
  url.searchParams.set('limit', String(params.limit ?? 50));
  if (params.cursor) url.searchParams.set('cursor', params.cursor);

  // fetchWithTimeout wraps fetch with a 10-second AbortController deadline
  const response = await fetchWithTimeout(url.toString());

  if (!response.ok) {
    throw new Error(`fetchMyFeature failed: ${response.status} ${response.statusText}`);
  }

  return response.json() as Promise<MyFeatureResponse>;
}
```

`getEventsApiBaseUrl()` reads `import.meta.env.VITE_EVENTS_API_URL` and
defaults to `http://localhost:8787` — it must be called at request time, not
at module load time, so tests can override the env variable.

**All reads** use `fetchWithTimeout`.  On abort it throws a recognisable
`'timed out'` message so the UI can show a specific timeout message rather
than a generic error.

---

### 6.2 CSRF Protection for Mutations

POST, PUT, PATCH, and DELETE requests must go through `csrfFetch` instead of
plain `fetch` or `fetchWithTimeout`:

```ts
import { csrfFetch } from './csrfFetch';

export async function createTemplate(body: CreateTemplateBody): Promise<Template> {
  const BASE_URL = getEventsApiBaseUrl();
  const response = await csrfFetch(`${BASE_URL}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!response.ok) throw new Error(`createTemplate failed: ${response.status}`);
  return response.json();
}
```

`csrfFetch` fetches a CSRF token from `/api/csrf-token` (cached in memory per
origin for up to one hour) and attaches it as the `X-CSRF-Token` header with
`credentials: 'include'`.  You do not need to manage the token yourself.

---

### 6.3 SSE Live Feed

The event stream is opened once by the page component (or a containing hook)
and feeds into the shared `useEventStore`:

```ts
import { openEventStream } from '../services/eventStream';
import { useEventStore } from '../store/eventStore';

// Inside a page component or hook
const appendEvents = useEventStore((s) => s.appendEvents);

useEffect(() => {
  const { close } = openEventStream(`${BASE_URL}/api/events/stream`, {
    onEvent: (event) => appendEvents([event]),
    onFallback: () => {
      // Stream unavailable — switch to polling
      startPolling();
    },
  });
  return close;
}, [appendEvents]);
```

`openEventStream` calls `hydrateNotificationStatus` on each arriving event
before passing it to `onEvent`, so `notificationStatus` is always populated
before the event reaches the store.

---

### 6.4 End-to-End Flow Diagram

```
Browser                 Service layer              Zustand store        Component
──────                  ─────────────              ─────────────        ─────────

Page mounts         ──► fetchWithTimeout()     ──► setEvents()      ──► reads via
                        eventsApi.ts               eventStore.ts         useEventStore()
                                                                         or selector hook

SSE message arrives ──► openEventStream()      ──► appendEvents()   ──► re-renders
                        eventStream.ts             eventStore.ts         automatically

User changes filter ────────────────────────────► setSearch() /     ──► selector
                                                   setCategoryFilter()   re-computes
                                                   eventStore.ts

Status-change event ──► updateEventStatus()    ──► patches single   ──► detail view
arrives via SSE         eventStore.ts              event in-place        re-renders
```

---

## 7. Custom Hooks and Selectors

Hooks are the bridge between stores and components.  A hook may:

- Subscribe to a **slice** of a Zustand store (using `useShallow` to avoid
  re-renders when unrelated fields change).
- Apply `useMemo` to compute derived data (filtered lists, option arrays).
- Encapsulate all async fetch logic for a single view.

**Selector example — subscribe to only what you need:**

```ts
// dashboard/src/hooks/useEventSelectors.ts (simplified)
import { useShallow } from 'zustand/react/shallow';
import { useEventStore } from '../store/eventStore';
import { filterEvents } from '../utils/eventFilters';

export function useFilteredEvents() {
  // useShallow compares the returned object shallowly,
  // so this hook only re-renders when events or filters actually change
  const { events, filters } = useEventStore(
    useShallow((s) => ({ events: s.events, filters: s.filters }))
  );

  return useMemo(() => filterEvents(events, filters), [events, filters]);
}

export function useEventLoadingState() {
  return useEventStore(
    useShallow((s) => ({
      isLoading: s.isLoading,
      error: s.error,
      lastSuccessfulSyncAt: s.lastSuccessfulSyncAt,
    }))
  );
}
```

**Rules for hooks:**
- Use `useShallow` whenever subscribing to multiple fields from a store.
  Without it, every store mutation causes a re-render even if the subscribed
  fields did not change.
- Expensive derivations (filtering, sorting, grouping) must be wrapped in
  `useMemo`.
- Hooks that fetch server data must cancel in-flight requests on unmount via
  `AbortController` (see Section 5 above).
- Do not put business logic in components.  If a component needs to transform
  data, the transformation belongs in a hook or utility function.

---

## 8. Discriminated Union State Pattern

Use a discriminated union for async state in hooks and components.  It
eliminates impossible states (e.g., `isLoading: true` and `error: "..."` at
the same time) and makes exhaustive handling straightforward in JSX.

```ts
// frontend/src/hooks/usePreferences.ts
export type PreferencesState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'success'; data: RecipientPreferences }
  | { status: 'error'; error: string };
```

**Hook implementation:**

```ts
export function usePreferences(recipient: string) {
  const [state, setState] = useState<PreferencesState>({ status: 'idle' });

  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const data = await preferenceService.getPreferences(recipient);
      setState({ status: 'success', data });
    } catch (err) {
      setState({ status: 'error', error: String(err) });
    }
  }, [recipient]);

  useEffect(() => { load(); }, [load]);

  return { state, reload: load };
}
```

**Component rendering:**

```tsx
function PreferencesPage({ recipient }: { recipient: string }) {
  const { state } = usePreferences(recipient);

  if (state.status === 'idle' || state.status === 'loading') {
    return <Spinner />;
  }
  if (state.status === 'error') {
    return <ErrorBanner message={state.error} />;
  }
  // TypeScript narrows state.data as RecipientPreferences here
  return <PreferencesForm data={state.data} />;
}
```

Apply this pattern for any async data hook.  Avoid the boolean-flag approach
(`isLoading`, `isError`, `isSuccess` as separate `boolean` fields) — it
produces 2^n possible combinations, most of which are invalid.

---

## 9. Optimistic Updates

When a mutation is cheap to reverse (toggling a preference, renaming a saved
filter), apply the change to local state immediately and roll back on failure.
This makes the UI feel instant even on a slow network.

```ts
// Optimistic update pattern from usePreferences
const setChannel = useCallback(
  async (channel: DeliveryChannel, enabled: boolean) => {
    // Guard: only optimistic-update when we have a known-good baseline
    if (state.status !== 'success') return;
    const previous = state.data;

    // 1. Apply change immediately
    setState({
      status: 'success',
      data: { ...previous, channels: { ...previous.channels, [channel]: enabled } },
    });

    try {
      // 2. Confirm with the service
      await preferenceService.setChannel(recipient, channel, enabled);
    } catch (err) {
      // 3. Revert on failure and show an error
      setState({ status: 'success', data: previous });
      showError(`Failed to update ${channel} preference.`);
    }
  },
  [state, recipient, showError]
);
```

**Rules for optimistic updates:**
- Always keep a reference to `previous` before applying the optimistic change.
- Always revert `previous` in the catch block.
- Always show a toast on failure so the user knows the update did not persist.
- Do not apply optimistic updates to destructive or irreversible operations
  (deletions, sends, deployments).  Confirm those with a dialog first.

---

## 10. localStorage Persistence Rules

Several stores persist slices of state to `localStorage`.  Follow these rules
when adding persistence:

| Key | Store | What is persisted |
|---|---|---|
| `notifychain:sortBy` | `useEventStore` | Active sort field for the event table |
| `notify-chain:wallet-address` | `useWalletStore` | Connected wallet public key |
| `notify-chain:timezone-preference` | `useTimezoneStore` | `'local'` / `'utc'` / `'custom'` |
| `notify-chain:locale-preference` | `useTimezoneStore` | BCP 47 locale string |
| `notify-chain-saved-filters` | `useSavedFilters` | Serialised array of saved filter objects |
| `notify-chain-theme` | `useTheme` | `'dark'` / `'light'` |

**Rules:**
1. **Never store tokens, secrets, API keys, passwords, or credentials in
   `localStorage`.**  `useWalletStore` enforces this via a regex guard that
   blocks sensitive key names — do not bypass it.
2. Use the `notify-chain:` or `notify-chain-` namespace prefix for all new
   keys to avoid collisions with other apps on the same origin.
3. Prefer Zustand's `persist` middleware (used by `useSavedFilters`) over
   manual `localStorage.setItem` calls.  The middleware handles serialisation,
   deserialisation, and version migration.
4. When adding a new persisted field, document the key in the table above and
   add a migration strategy if the shape of the stored value may change.

---

## 11. Component State Responsibilities by Layer

This table maps layers of the UI to the state mechanism they own.

| Layer | Owns | Mechanism |
|---|---|---|
| `App.tsx` | Active tab, drawer open/closed, help modal, command palette | `useState` |
| `App.tsx` | Tab↔hash synchronisation | `useEffect` + `window.location.hash` |
| `EventExplorerPage` | Fetched events, filter state, sync status | `useEventStore` (Zustand) |
| `WebhookDashboardPage` | Delivery list, chart data, filters, polling state | `useWebhookDashboard` hook (`useState`) |
| `NotificationTimelineView` | KPI data, loading state | `useNotificationSummary` hook (`useState`) |
| `RpcBenchmarkPage` | Endpoint list, latency results, benchmark running | `useRpcBenchmarkStore` (Zustand) |
| `PreferencesPage` (frontend) | Preference data, optimistic mutations | `usePreferences` hook (`useState`) |
| `SavedFiltersPanel` | Saved filter list, persistence | `useSavedFilters` (Zustand + persist) |
| `ToastProvider` | Toast queue | `useReducer` via `ToastContext` |
| Any component | Modal open/closed, clipboard feedback, hover state | `useState` local to the component |

The key rule is **page-scoped data lives in hooks, cross-page data lives in
stores**.  `WebhookDashboardPage` and `NotificationTimelineView` each fetch
data only they display, so that data lives in their respective hooks.
`EventExplorerPage` feeds the `SyncStatus` badge in the top bar and the
`ContractDetailPage` link, so its data lives in the shared `useEventStore`.

---

## 12. Decision Checklist

Before adding new state, work through this checklist:

```
Is the state only presentational (open/closed, hover, clipboard feedback)?
  └─ YES → useState in the component. Done.
  └─ NO  ↓

Is the state only needed by one page or view?
  └─ YES → useState inside a custom hook for that page. Done.
  └─ NO  ↓

Is the state app-wide and event-driven with ADD/REMOVE semantics
(like a toast queue)?
  └─ YES → React Context with useReducer. Done.
  └─ NO  ↓

Does the state need to be shared across pages or survive unmounts?
  └─ YES → Zustand store in src/store/ (dashboard) or src/stores/ (frontend).
            Does it also need to survive page reloads?
            └─ YES → Add persist middleware or manual localStorage write.
                      Follow the persistence rules in Section 10.
            └─ NO  → Plain Zustand store, no persistence.
```

---

## Related Documents

| Document | Contents |
|---|---|
| [`FRONTEND_ARCHITECTURE.md`](FRONTEND_ARCHITECTURE.md) | Directory structure, routing, components, hooks, and step-by-step guides |
| [`FRONTEND_CODING_STANDARDS.md`](FRONTEND_CODING_STANDARDS.md) | Naming conventions, component structure template, TypeScript/React patterns |
| [`ARCHITECTURE_OVERVIEW.md`](ARCHITECTURE_OVERVIEW.md) | Full system architecture including the listener and smart contract layers |
| [`BACKEND_ARCHITECTURE.md`](BACKEND_ARCHITECTURE.md) | Listener service internals |
| [`listener/API.md`](listener/API.md) | Complete listener REST API reference |
