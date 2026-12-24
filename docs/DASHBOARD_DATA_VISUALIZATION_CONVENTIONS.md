# Dashboard Data Visualization Conventions

This guide defines consistent presentation rules for dashboard components in Notify-Chain. Use these conventions when building or reviewing charts, tables, cards, and tooltips so operators see the same value formats regardless of which screen they are on.

## Scope

These conventions apply to dashboard UI in `dashboard/src/` (event explorers, notification tables, metrics cards, charts, export history, and provider-facing views).

## 1. Date and Time Conventions

### Storage vs. display

- **Store and transport** timestamps as Unix milliseconds (`number`) or ISO-8601 strings from APIs.
- **Display** timestamps in a human-readable format; never show raw epoch values in the UI.

### Timezone rules

| Context | Rule | Example |
|---|---|---|
| Default UI display | Show in the viewer's local timezone with an explicit timezone label when the context is ambiguous (logs, audits, exports). | `2026-03-26 14:05:32 PST` |
| Event/audit timestamps | Prefer local time for readability, but include UTC in tooltips or detail views for cross-region debugging. | Tooltip: `2026-03-26T22:05:32Z (UTC)` |
| Chart axes (time series) | Use local timezone consistently across the whole chart; label the axis with the timezone. | X-axis label: `Time (local)` |
| API/debug payloads | Use ISO-8601 UTC. | `2026-03-26T22:05:32.123Z` |
| Relative time | Use relative labels only for recent activity ("2 min ago") and always pair with an absolute timestamp on hover/focus. | `2 min ago` + title `2026-03-26 14:05:32 PST` |

### Formatting rules

- Use a single shared formatter utility for dates (avoid ad-hoc `toLocaleString()` calls in components).
- Default date-time format: `YYYY-MM-DD HH:mm:ss` (24-hour) or locale-aware equivalent with seconds for audit/event rows.
- Date-only values (filters, day buckets): `YYYY-MM-DD`.
- Do not mix 12-hour and 24-hour formats on the same screen.
- When sorting by time, sort by the underlying numeric timestamp, not the formatted string.

### Example

```ts
// Preferred: shared formatter
formatDateTime(event.receivedAt); // "2026-03-26 14:05:32 PDT"
formatDateTimeUtc(event.receivedAt); // "2026-03-26T21:05:32Z"

// Tooltip pattern
<span title={formatDateTimeUtc(ts)}>{formatRelativeOrAbsolute(ts)}</span>
```

## 2. Numeric Formatting Rules

### General rules

- Use `Intl.NumberFormat` (or a shared number-format helper) instead of manual string concatenation.
- Never truncate meaningful identifiers (hashes, IDs, addresses); truncate only for display with copy affordance.
- Right-align numeric columns in tables.

### Counts and integers

| Value type | Rule | Example |
|---|---|---|
| Event counts | Group thousands; no decimal places. | `1,234` |
| Retry/attempt counts | Integer, no grouping required below 10,000 but grouping is allowed consistently. | `3`, `1,024` |
| Pagination totals | Group thousands; include unit label. | `12,480 events` |

### Amounts and currency/token values

| Value type | Rule | Example |
|---|---|---|
| XLM / token amounts | Show up to 7 decimal places only when precision matters; trim trailing zeros for display. | `12.5 XLM`, `0.0001234 XLM` |
| USD-equivalent values | 2 decimal places, locale currency formatting. | `$1,234.56` |
| Percentages | 1 decimal place for rates; 0 decimals for coarse progress. Include `%` symbol. | `98.4%`, `75%` |
| Large compact metrics | Use compact notation only on summary cards, not in tables/detail views. | Card: `12.4K`; Table: `12,400` |

### Network and ledger values

| Value type | Rule | Example |
|---|---|---|
| Ledger sequence | Integer, grouped thousands. | `52,341,009` |
| Latency/duration | Use ms under 1s, seconds with 1 decimal above 1s, minutes above 60s. | `240 ms`, `1.8 s`, `2m 10s` |
| Block/ledger lag | Integer count with unit. | `3 ledgers behind` |
| Hash/tx ID | Truncate middle, preserve first 6 and last 4 chars; show full value on copy/tooltip. | `abc123…wxyz` |

### Example

```ts
const count = new Intl.NumberFormat('en-US').format(totalEvents); // "1,234"
const pct = `${rate.toFixed(1)}%`; // "98.4%"
const ledger = new Intl.NumberFormat('en-US').format(ledgerSeq); // "52,341,009"
```

## 3. Chart Labeling Conventions

### Required labels

Every chart must include:

- **Title**: what is being measured (noun phrase). Example: `Notification Deliveries by Channel`.
- **X-axis label**: dimension and unit/timezone when applicable. Example: `Date (local)`.
- **Y-axis label**: metric name and unit. Example: `Events (count)`.
- **Legend**: required when more than one series is shown; use plain-language series names.
- **Tooltip**: show exact value, full timestamp, and series name.

### Naming rules

- Use product/domain terms consistently: `Notification`, `Event`, `Delivery Attempt`, `Failure`.
- Prefer singular metric names in axis labels (`Events`, not `Event(s)`), and handle pluralization in values.
- Do not abbreviate units except standard ones (`ms`, `s`, `%`, `USD`, `XLM`).
- Use sentence case for chart titles and labels.

### Color and state conventions

- Reuse theme/status tokens; do not hard-code one-off colors per chart.
- Status colors should be consistent across charts and tables:
  - Success/Delivered: green token
  - Pending/In progress: amber token
  - Failed/Error: red token
  - Neutral/Info: blue/gray token
- When color conveys meaning, also provide a text label or pattern (do not rely on color alone).

### Empty, loading, and error states

- Loading: show a skeleton/placeholder with the chart frame preserved (no layout jump).
- Empty: show `No data for the selected range` and keep axis/title visible.
- Error: show a concise error message with a retry action; do not display stale values without a "stale" indicator.

### Example

```text
Title: Notification deliveries by channel
Y-axis: Deliveries (count)
X-axis: Date (local)
Legend: Discord, Email, Webhook
Tooltip: 2026-03-26 14:00 PDT · Discord · 128 deliveries
Empty state: No data for the selected range
```

## 4. Consistency Checklist (for PR review)

- [ ] Timestamps use a shared formatter and include timezone context where needed.
- [ ] Counts/amounts/percentages use shared numeric formatting rules.
- [ ] Table numeric columns are right-aligned and use consistent precision.
- [ ] Charts have title, axis labels (with units), legend (when needed), and tooltips.
- [ ] Empty/loading/error states are explicit and non-misleading.
- [ ] New visualizations include an example in docs/story or test fixtures when practical.

## Related files

- `dashboard/src/components/EventExplorerTable.tsx`
- `dashboard/src/components/ExportHistoryTable.tsx`
- `dashboard/src/components/MetricCard.tsx`
- `dashboard/src/components/monitoring/AnalyticsCharts.tsx`
