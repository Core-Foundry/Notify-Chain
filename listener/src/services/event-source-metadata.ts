/**
 * Source metadata attached to every stored/emitted event (#1307).
 *
 * The fields mirror the provenance record created during ingestion while
 * remaining nullable so legacy records or partially configured callers can be
 * represented without guessing. The original event payload is always kept
 * separately and is never mutated by source enrichment.
 */

import type { EventProvenance, IngestionPath } from './event-provenance';

export interface EventSourceMetadata {
  /** Stellar network the event was observed on, when configured. */
  network: string | null;
  /** Contract identifier that emitted the event, when known. */
  contract: string | null;
  /** Ledger sequence containing the event, when known. */
  ledger: number | null;
  /** How the event entered the listener (`rpc-poll`, `backfill`, `replay`). */
  ingestionPath: IngestionPath | null;
}

export interface EventSourceMetadataInput {
  network?: string | null;
  contract?: string | null;
  ledger?: number | null;
  ingestionPath?: IngestionPath | null;
}

function normalizeString(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function buildEventSourceMetadata(input: EventSourceMetadataInput): EventSourceMetadata {
  return {
    network: normalizeString(input.network),
    contract: normalizeString(input.contract),
    ledger:
      typeof input.ledger === 'number' && Number.isFinite(input.ledger) && input.ledger >= 0
        ? input.ledger
        : null,
    ingestionPath: input.ingestionPath ?? null,
  };
}

export function eventSourceMetadataFromProvenance(
  provenance: EventProvenance | null | undefined,
): EventSourceMetadata | null {
  if (!provenance) return null;
  return buildEventSourceMetadata({
    network: provenance.network,
    contract: provenance.contract,
    ledger: provenance.ledger,
    ingestionPath: provenance.ingestionPath,
  });
}
