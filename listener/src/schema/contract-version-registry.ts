/**
 * Contract Version Registry (Task 1)
 *
 * Associates supported event schemas with specific contract versions so that
 * maintainers can detect incompatible event changes at startup or during CI.
 *
 * Concepts
 * --------
 * - A *contract version* is the integer value returned by the on-chain
 *   `version()` entry point (currently `1`).
 * - A *schema snapshot* is the set of event definitions that the off-chain
 *   consumer expects for that contract version. It re-uses the existing
 *   `OffConsumerEventSchema` shape from `compatibility-check.ts`.
 * - A *version diagnostic* is a structured object describing the result of a
 *   compatibility check: either `compatible`, `unsupported` (the contract
 *   version has no snapshot registered), or `incompatible` (a registered
 *   snapshot was found but field-level mismatches exist).
 * - An *event schema identifier* is a stable, human-readable string of the
 *   form `<event>/v<major>` (for example `task/v1`, `submission/v1`) that
 *   identifies the structure expected for a single contract event. Downstream
 *   consumers can use it to detect schema changes without inspecting fields.
 *
 * Schema identifier rules
 * -----------------------
 * - Identifiers are derived from the event name plus a positive integer major
 *   version: `deriveSchemaIdentifier('task', 1) === 'task/v1'`.
 * - A schema change that alters the expected structure must bump the major
 *   version (e.g. `task/v1` → `task/v2`), making the change distinguishable.
 * - Legacy events that carry no identifier are treated as version `1`
 *   (`LEGACY_SCHEMA_VERSION`), providing a compatibility path for existing
 *   consumers.
 *
 * Usage
 * -----
 * ```ts
 * const registry = new ContractVersionRegistry();
 * registry.register(1, snapshot_v1);
 * registry.registerSchemaIdentifier('task/v1', 1);
 *
 * const result = registry.resolveSchema(1);
 * // → { status: 'found', snapshot: snapshot_v1 }
 *
 * const id = registry.resolveSchemaIdentifier('task', 1);
 * // → 'task/v1'
 *
 * const diag = registry.diagnose(contractEvents, 1);
 * // → { status: 'compatible', contractVersion: 1, breakingChanges: [], ... }
 * ```
 */

import type { ContractEventSchema, OffConsumerEventSchema } from './compatibility-check';
import { checkSchemaCompatibility } from './compatibility-check';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/**
 * Major schema version assumed for legacy events that do not carry an explicit
 * schema identifier. Preserves backwards compatibility for existing consumers.
 */
export const LEGACY_SCHEMA_VERSION = 1;

/**
 * Build the canonical schema identifier for an event at a given major version.
 *
 * @example deriveSchemaIdentifier('task', 1) // 'task/v1'
 */
export function deriveSchemaIdentifier(eventName: string, majorVersion: number): string {
  if (!eventName || typeof eventName !== 'string') {
    throw new Error(
      `ContractVersionRegistry: eventName must be a non-empty string, got ${String(eventName)}`,
    );
  }
  if (!Number.isInteger(majorVersion) || majorVersion < 1) {
    throw new Error(
      `ContractVersionRegistry: majorVersion must be a positive integer, got ${majorVersion}`,
    );
  }
  return `${eventName}/v${majorVersion}`;
}

/**
 * Parse a schema identifier into its event name and major version.
 * Returns `null` when the identifier is malformed.
 */
export function parseSchemaIdentifier(
  identifier: string,
): { eventName: string; majorVersion: number } | null {
  const match = /^(.+)\/v(\d+)$/.exec(identifier);
  if (!match) return null;
  const majorVersion = Number(match[2]);
  if (!Number.isInteger(majorVersion) || majorVersion < 1) return null;
  return { eventName: match[1], majorVersion };
}

/** A complete schema snapshot keyed by event name for one contract version. */
export interface VersionedSchemaSnapshot {
  /** The contract version this snapshot covers (matches on-chain `version()`). */
  contractVersion: number;
  /** Full event definitions expected for this version. */
  events: OffConsumerEventSchema[];
  /**
   * Optional explicit schema identifiers for this snapshot, keyed by event
   * name. When omitted, identifiers are derived as `<event>/v1`.
   */
  schemaIdentifiers?: Record<string, string>;
}

/** Result of resolving a schema for a given contract version. */
export type SchemaResolutionResult =
  | { status: 'found'; snapshot: VersionedSchemaSnapshot }
  | {
      status: 'not_found';
      requestedVersion: number;
      registeredVersions: number[];
      message: string;
    };

/** Possible outcomes of a version-aware compatibility check. */
export type VersionDiagnosticStatus = 'compatible' | 'incompatible' | 'unsupported';

export interface VersionDiagnostic {
  /** Overall outcome. */
  status: VersionDiagnosticStatus;
  /** The contract version that was evaluated. */
  contractVersion: number;
  /** Human-readable summary of the outcome. */
  message: string;
  /** Field-level breaking changes (empty when `compatible` or `unsupported`). */
  breakingChanges: string[];
  /** Non-breaking additions (empty when `unsupported`). */
  safeAdditions: string[];
  /** All contract versions that have a registered snapshot. */
  registeredVersions: number[];
}

// ---------------------------------------------------------------------------
// Registry implementation
// ---------------------------------------------------------------------------

/**
 * Maintains a mapping of `contractVersion → VersionedSchemaSnapshot` and
 * exposes version-aware schema resolution and diagnostic generation.
 */
export class ContractVersionRegistry {
  private readonly snapshots = new Map<number, VersionedSchemaSnapshot>();
  /** Maps schema identifier (e.g. `task/v1`) → contract version. */
  private readonly schemaIdentifiers = new Map<string, number>();

  // -------------------------------------------------------------------------
  // Registration
  // -------------------------------------------------------------------------

  /**
   * Register a schema snapshot for a specific contract version.
   *
   * Calling this with an already-registered version overwrites the previous
   * snapshot — useful in tests and when updating schemas in-place.
   *
   * @throws {Error} if `contractVersion` is not a positive integer.
   */
  register(contractVersion: number, events: OffConsumerEventSchema[]): this {
    if (!Number.isInteger(contractVersion) || contractVersion < 1) {
      throw new Error(
        `ContractVersionRegistry: contractVersion must be a positive integer, got ${contractVersion}`,
      );
    }
    if (!Array.isArray(events) || events.length === 0) {
      throw new Error(
        `ContractVersionRegistry: events must be a non-empty array for version ${contractVersion}`,
      );
    }
    this.snapshots.set(contractVersion, { contractVersion, events });
    return this;
  }

  /**
   * Associate an explicit schema identifier (e.g. `task/v1`) with a contract
   * version. The contract version must already be registered.
   *
   * @throws {Error} if the identifier is malformed or the version is unknown.
   */
  registerSchemaIdentifier(identifier: string, contractVersion: number): this {
    if (!parseSchemaIdentifier(identifier)) {
      throw new Error(
        `ContractVersionRegistry: malformed schema identifier "${identifier}". ` +
          `Expected the form "<event>/v<major>" (e.g. "task/v1").`,
      );
    }
    if (!this.snapshots.has(contractVersion)) {
      throw new Error(
        `ContractVersionRegistry: cannot register schema identifier "${identifier}" ` +
          `for unregistered contract version ${contractVersion}.`,
      );
    }
    this.schemaIdentifiers.set(identifier, contractVersion);
    return this;
  }

  /**
   * Remove the snapshot for a specific contract version, along with any schema
   * identifiers pointing at it.
   * Returns `true` if a snapshot was found and removed, `false` otherwise.
   */
  deregister(contractVersion: number): boolean {
    const removed = this.snapshots.delete(contractVersion);
    if (removed) {
      for (const [identifier, version] of this.schemaIdentifiers) {
        if (version === contractVersion) {
          this.schemaIdentifiers.delete(identifier);
        }
      }
    }
    return removed;
  }

  // -------------------------------------------------------------------------
  // Query
  // -------------------------------------------------------------------------

  /**
   * Returns all registered contract versions in ascending order.
   */
  registeredVersions(): number[] {
    return [...this.snapshots.keys()].sort((a, b) => a - b);
  }

  /**
   * Returns `true` when a snapshot exists for `contractVersion`.
   */
  has(contractVersion: number): boolean {
    return this.snapshots.has(contractVersion);
  }

  /**
   * Returns all registered schema identifiers in ascending order.
   */
  registeredSchemaIdentifiers(): string[] {
    return [...this.schemaIdentifiers.keys()].sort();
  }

  /**
   * Resolve the schema identifier for a given event name and contract version.
   *
   * Resolution order:
   * 1. An explicitly registered identifier for the version (via
   *    `registerSchemaIdentifier` or `snapshot.schemaIdentifiers`).
   * 2. A derived identifier `<event>/v<LEGACY_SCHEMA_VERSION>` for legacy
   *    events without an explicit identifier.
   *
   * Returns `null` when no snapshot is registered for `contractVersion`.
   */
  resolveSchemaIdentifier(eventName: string, contractVersion: number): string | null {
    const snapshot = this.snapshots.get(contractVersion);
    if (!snapshot) return null;

    const explicit = snapshot.schemaIdentifiers?.[eventName];
    if (explicit) return explicit;

    for (const [identifier, version] of this.schemaIdentifiers) {
      if (version !== contractVersion) continue;
      const parsed = parseSchemaIdentifier(identifier);
      if (parsed && parsed.eventName === eventName) {
        return identifier;
      }
    }

    // Compatibility path: legacy events without identifiers default to v1.
    return deriveSchemaIdentifier(eventName, LEGACY_SCHEMA_VERSION);
  }

  /**
   * Resolve the contract version associated with a schema identifier.
   * Returns `null` when the identifier is unknown or malformed.
   */
  resolveVersionForSchemaIdentifier(identifier: string): number | null {
    const direct = this.schemaIdentifiers.get(identifier);
    if (direct !== undefined) return direct;

    const parsed = parseSchemaIdentifier(identifier);
    if (!parsed) return null;

    for (const [version, snapshot] of this.snapshots) {
      if (snapshot.schemaIdentifiers?.[parsed.eventName] === identifier) {
        return version;
      }
    }
    return null;
  }

  /**
   * Resolve the schema snapshot for a given contract version.
   *
   * Returns a discriminated union — callers must handle both `found` and
   * `not_found` branches.
   */
  resolveSchema(contractVersion: number): SchemaResolutionResult {
    const snapshot = this.snapshots.get(contractVersion);
    if (snapshot) {
      return { status: 'found', snapshot };
    }
    const registered = this.registeredVersions();
    return {
      status: 'not_found',
      requestedVersion: contractVersion,
      registeredVersions: registered,
      message:
        `No schema snapshot registered for contract version ${contractVersion}. ` +
        `Registered versions: [${registered.join(', ') || 'none'}]. ` +
        `Register a snapshot with ContractVersionRegistry.register(${contractVersion}, events).`,
    };
  }

  // -------------------------------------------------------------------------
  // Diagnostics
  // -------------------------------------------------------------------------

  /**
   * Run a full compatibility check between live contract events and the
   * registered snapshot for `contractVersion`.
   *
   * Returns a `VersionDiagnostic` with status:
   * - `unsupported` — no snapshot is registered for `contractVersion`.
   * - `compatible`  — all consumer-expected fields match the contract events.
   * - `incompatible`— one or more breaking changes were detected.
   */
  diagnose(
    contractEvents: Map<string, ContractEventSchema>,
    contractVersion: number,
  ): VersionDiagnostic {
    const registered = this.registeredVersions();
    const resolution = this.resolveSchema(contractVersion);

    if (resolution.status === 'not_found') {
      return {
        status: 'unsupported',
        contractVersion,
        message:
          `Contract version ${contractVersion} is not supported. ` +
          `Supported versions: [${registered.join(', ') || 'none'}]. ` +
          `Add a snapshot via ContractVersionRegistry.register(${contractVersion}, events) ` +
          `to enable compatibility checking for this version.`,
        breakingChanges: [],
        safeAdditions: [],
        registeredVersions: registered,
      };
    }

    const { snapshot } = resolution;
    const consumerSchema = { events: snapshot.events };
    const result = checkSchemaCompatibility(contractEvents, consumerSchema);

    if (result.compatible) {
      return {
        status: 'compatible',
        contractVersion,
        message: `Contract version ${contractVersion} is fully compatible with the registered schema.`,
        breakingChanges: [],
        safeAdditions: result.safeAdditions,
        registeredVersions: registered,
      };
    }

    return {
      status: 'incompatible',
      contractVersion,
      message:
        `Contract version ${contractVersion} is incompatible with the registered schema. ` +
        `Found ${result.breakingChanges.length} breaking change(s). ` +
        `Review the breakingChanges field for details.`,
      breakingChanges: result.breakingChanges,
      safeAdditions: result.safeAdditions,
      registeredVersions: registered,
    };
  }

  /**
   * Clear all registered snapshots and schema identifiers. Primarily useful in
   * test teardowns.
   */
  clear(): void {
    this.snapshots.clear();
    this.schemaIdentifiers.clear();
  }
}

// ---------------------------------------------------------------------------
// Module-level singleton
// ---------------------------------------------------------------------------

let _registry: ContractVersionRegistry | null = null;

/** Returns the module-level singleton registry, creating it on first call. */
export function getContractVersionRegistry(): ContractVersionRegistry {
  if (!_registry) {
    _registry = new ContractVersionRegistry();
  }
  return _registry;
}

/** Replace the singleton. Use in tests or during bootstrap. */
export function setContractVersionRegistry(registry: ContractVersionRegistry): void {
  _registry = registry;
}

/** Reset the singleton to `null`. Use in test teardowns. */
export function resetContractVersionRegistry(): void {
  _registry = null;
}
