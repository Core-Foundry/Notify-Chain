/**
 * Deterministic event ordering (#1256).
 *
 * Events are processed in canonical chain order:
 *   ledger sequence -> transaction position -> operation position -> event index,
 * with the event id as the final tiebreaker so the order is total and stable
 * across restarts, replays and differing provider page orders.
 *
 * Missing metadata never throws: an unknown position sorts after every known
 * position at the same level, so partially-annotated events still get a
 * reproducible place in the sequence.
 */

export interface OrderableEvent {
  id: string;
  ledger?: number | null;
  txIndex?: number | null;
  opIndex?: number | null;
  eventIndex?: number | null;
}

function cmpPosition(a: number | null | undefined, b: number | null | undefined): number {
  const aKnown = typeof a === 'number' && Number.isFinite(a);
  const bKnown = typeof b === 'number' && Number.isFinite(b);
  if (aKnown && bKnown) return (a as number) - (b as number);
  if (aKnown) return -1;
  if (bKnown) return 1;
  return 0;
}

/** Comparator implementing canonical ordering. */
export function compareEvents(a: OrderableEvent, b: OrderableEvent): number {
  return (
    cmpPosition(a.ledger, b.ledger) ||
    cmpPosition(a.txIndex, b.txIndex) ||
    cmpPosition(a.opIndex, b.opIndex) ||
    cmpPosition(a.eventIndex, b.eventIndex) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/** Returns a new array in canonical order; the input is not mutated. */
export function orderEvents<T extends OrderableEvent>(events: readonly T[]): T[] {
  return [...events].sort(compareEvents);
}

/**
 * Parses Soroban/Horizon paging-token style ids (`<toid>-<eventIndex>`) into
 * ordering positions when explicit metadata is absent. TOID layout:
 * ledger << 32 | txIndex << 12 | opIndex.
 */
export function positionFromPagingToken(token: string): Partial<OrderableEvent> {
  const m = /^(\d+)-(\d+)$/.exec(token);
  if (!m) return {};
  try {
    const toid = BigInt(m[1]);
    return {
      ledger: Number(toid >> 32n),
      txIndex: Number((toid >> 12n) & 0xfffffn),
      opIndex: Number(toid & 0xfffn),
      eventIndex: Number(m[2]),
    };
  } catch {
    return {};
  }
}
