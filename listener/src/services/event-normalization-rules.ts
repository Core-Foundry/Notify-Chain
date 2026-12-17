/**
 * Configurable normalization rules (issue #1310).
 *
 * Different contract implementations can emit the same logical event in
 * different shapes, for example under another event name or with the name in
 * a different topic slot. A rule maps such a representation onto the
 * internal event model after `normalizeSorobanEvent` has decoded it.
 *
 * Rules are deliberately narrow:
 * - A rule may only change the mappable fields (`eventName`, `topic`,
 *   `value`). Source identifiers (`eventId`, `contractAddress`, `ledger`,
 *   `txHash`, `eventType`) always come from the RPC event.
 * - Any other key a rule returns is an unrecognized field. The registry's
 *   policy decides what happens: `drop` (default) ignores it and reports its
 *   name in `normalization.unrecognizedFields`; `reject` fails normalization
 *   for that event.
 * - Matching rules run in registration order; each sees the previous
 *   rule's output.
 * - The decoded values from before any rule ran are kept in
 *   `normalization.raw`, so the original representation stays available.
 */

/** Fields of the internal event model a rule is allowed to set. */
export const MAPPABLE_FIELDS = ['eventName', 'topic', 'value'] as const;

export type MappableField = (typeof MAPPABLE_FIELDS)[number];

export interface MappableEventFields {
  eventName: string | null;
  topic: string[];
  value: string;
}

/** What a rule sees: the decoded event fields plus its source identifiers. */
export interface NormalizationRuleInput extends MappableEventFields {
  eventId: string;
  contractAddress: string;
  eventType: string;
  ledger: number;
  txHash: string | null;
}

export interface NormalizationRule {
  /** Unique id, reported in `normalization.appliedRules`. */
  id: string;
  /** Only apply to events from this contract. Omit to match every contract. */
  contractAddress?: string;
  /** Only apply to events with one of these (pre-rule) names. Omit to match every name. */
  eventNames?: readonly string[];
  /**
   * Returns the fields to override. Return an empty object to leave the event
   * unchanged. Must not mutate its input.
   */
  map(event: Readonly<NormalizationRuleInput>): Record<string, unknown>;
}

export type UnrecognizedFieldPolicy = 'drop' | 'reject';

/** Metadata attached to a normalized event when at least one rule matched. */
export interface NormalizationRuleMetadata {
  appliedRules: string[];
  /** Keys returned by rules that are not mappable fields (policy `drop`). */
  unrecognizedFields: string[];
  /** Decoded values before any rule ran. */
  raw: MappableEventFields;
}

export type RuleApplicationResult =
  | { ok: true; fields: MappableEventFields; metadata: NormalizationRuleMetadata | null }
  | { ok: false; ruleId: string; detail: string };

function isMappableField(key: string): key is MappableField {
  return (MAPPABLE_FIELDS as readonly string[]).includes(key);
}

function validFieldValue(field: MappableField, value: unknown): boolean {
  switch (field) {
    case 'eventName':
      return value === null || typeof value === 'string';
    case 'topic':
      return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
    case 'value':
      return typeof value === 'string';
  }
}

export class NormalizationRuleRegistry {
  private readonly rules: NormalizationRule[] = [];

  constructor(private readonly unrecognizedFieldPolicy: UnrecognizedFieldPolicy = 'drop') {}

  register(rule: NormalizationRule): void {
    if (!rule || typeof rule.id !== 'string' || rule.id.trim() === '') {
      throw new Error('Normalization rule requires a non-empty id');
    }
    if (typeof rule.map !== 'function') {
      throw new Error(`Normalization rule "${rule.id}" requires a map function`);
    }
    if (this.rules.some((existing) => existing.id === rule.id)) {
      throw new Error(`Normalization rule "${rule.id}" is already registered`);
    }
    this.rules.push(rule);
  }

  unregister(id: string): boolean {
    const index = this.rules.findIndex((rule) => rule.id === id);
    if (index === -1) return false;
    this.rules.splice(index, 1);
    return true;
  }

  list(): readonly NormalizationRule[] {
    return [...this.rules];
  }

  get size(): number {
    return this.rules.length;
  }

  /**
   * Apply every matching rule to `input`. Returns `metadata: null` when no
   * rule matched, so events no rule targets are left exactly as decoded.
   */
  apply(input: NormalizationRuleInput): RuleApplicationResult {
    const raw: MappableEventFields = {
      eventName: input.eventName,
      topic: [...input.topic],
      value: input.value,
    };
    const matching = this.rules.filter(
      (rule) =>
        (rule.contractAddress === undefined || rule.contractAddress === input.contractAddress) &&
        (rule.eventNames === undefined ||
          (raw.eventName !== null && rule.eventNames.includes(raw.eventName))),
    );
    if (matching.length === 0) {
      return { ok: true, fields: raw, metadata: null };
    }

    let current: MappableEventFields = { ...raw, topic: [...raw.topic] };
    const appliedRules: string[] = [];
    const unrecognized = new Set<string>();

    for (const rule of matching) {
      let output: Record<string, unknown>;
      try {
        output = rule.map(Object.freeze({ ...input, ...current, topic: [...current.topic] }));
      } catch {
        return { ok: false, ruleId: rule.id, detail: `Normalization rule "${rule.id}" threw` };
      }
      if (output === null || typeof output !== 'object' || Array.isArray(output)) {
        return {
          ok: false,
          ruleId: rule.id,
          detail: `Normalization rule "${rule.id}" must return an object`,
        };
      }

      const next = { ...current, topic: [...current.topic] };
      for (const [key, value] of Object.entries(output)) {
        if (!isMappableField(key)) {
          if (this.unrecognizedFieldPolicy === 'reject') {
            return {
              ok: false,
              ruleId: rule.id,
              detail: `Normalization rule "${rule.id}" set unrecognized field "${key}"`,
            };
          }
          unrecognized.add(key);
          continue;
        }
        if (!validFieldValue(key, value)) {
          return {
            ok: false,
            ruleId: rule.id,
            detail: `Normalization rule "${rule.id}" set "${key}" to an invalid value`,
          };
        }
        (next as Record<MappableField, unknown>)[key] =
          key === 'topic' ? [...(value as string[])] : value;
      }
      current = next;
      appliedRules.push(rule.id);
    }

    return {
      ok: true,
      fields: current,
      metadata: { appliedRules, unrecognizedFields: [...unrecognized], raw },
    };
  }
}

let defaultRegistry: NormalizationRuleRegistry | null = null;

/** Process-wide registry used by the event subscriber. Empty until rules are registered. */
export function getNormalizationRuleRegistry(): NormalizationRuleRegistry {
  if (!defaultRegistry) defaultRegistry = new NormalizationRuleRegistry();
  return defaultRegistry;
}

/** Test hook: replace (or reset with `null`) the process-wide registry. */
export function setNormalizationRuleRegistry(registry: NormalizationRuleRegistry | null): void {
  defaultRegistry = registry;
}
