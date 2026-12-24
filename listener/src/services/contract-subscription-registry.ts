/**
 * ContractSubscriptionRegistry (#1317)
 *
 * Runtime registry of the contract monitoring configurations the listener
 * supports. Static `CONTRACT_ADDRESSES` configuration remains the seed source
 * at boot; the registry additionally accepts registrations through the
 * `/api/contracts` surface so deployments can add monitored contracts without
 * editing environment configuration and restarting.
 *
 * The registry is the single source of truth handed to the event subscriber:
 * every polling cycle reads the current registry contents, so a contract
 * registered through the API is picked up by the listener without a restart.
 *
 * Duplicate registration behaviour is defined and enforced here: an address
 * may be registered exactly once. Re-registering an already-supported contract
 * is rejected with {@link ContractSubscriptionConflictError} (HTTP 409) so
 * silent overwrites of an existing monitoring configuration cannot happen.
 */

import { ContractConfig } from '../types';
import {
  InputValidator,
  ValidationError,
  isNonEmptyString,
  isPositiveInteger,
  isValidStellarContractId,
} from '../utils/validation';
import logger from '../utils/logger';

/** Where a registry entry came from. */
export type ContractSubscriptionSource = 'env' | 'api';

/** A registered contract monitoring configuration. */
export interface ContractSubscriptionRecord extends ContractConfig {
  /** ISO timestamp at which the configuration was registered. */
  registeredAt: string;
  /** Whether the entry was seeded from env config or registered via the API. */
  source: ContractSubscriptionSource;
}

/** Raised when registering a contract address that is already registered. */
export class ContractSubscriptionConflictError extends Error {
  constructor(
    public readonly address: string,
    public readonly existing: ContractSubscriptionRecord,
  ) {
    super(`Contract ${address} is already registered for monitoring`);
    this.name = 'ContractSubscriptionConflictError';
  }
}

export interface ContractSubscriptionRegistryOptions {
  /** Seed entries, typically the parsed `CONTRACT_ADDRESSES` configuration. */
  contractConfigs?: ContractConfig[];
  /** Injectable clock for deterministic timestamps in tests. */
  now?: () => number;
}

function toRecord(
  config: ContractConfig,
  source: ContractSubscriptionSource,
  now: () => number,
): ContractSubscriptionRecord {
  const record: ContractSubscriptionRecord = {
    address: config.address,
    events: [...config.events],
    ...(config.userId !== undefined ? { userId: config.userId } : {}),
    ...(config.retentionPeriodMs !== undefined
      ? { retentionPeriodMs: config.retentionPeriodMs }
      : {}),
    ...(config.retentionDays !== undefined ? { retentionDays: config.retentionDays } : {}),
    registeredAt: new Date(now()).toISOString(),
    source,
  };
  Object.freeze(record.events);
  return Object.freeze(record);
}

export class ContractSubscriptionRegistry {
  private readonly entries = new Map<string, ContractSubscriptionRecord>();
  private readonly now: () => number;

  constructor(options: ContractSubscriptionRegistryOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    for (const config of options.contractConfigs ?? []) {
      this.registerValidated(config, 'env');
    }
  }

  /**
   * Validate and register a new contract monitoring configuration.
   *
   * Throws {@link ValidationError} for malformed input and
   * {@link ContractSubscriptionConflictError} when the address is already
   * registered — the duplicate case is never silently overwritten.
   */
  register(input: unknown): ContractSubscriptionRecord {
    const config = this.validate(input);
    return this.registerValidated(config, 'api');
  }

  /** Retrieve a single registered configuration by contract address. */
  get(address: string): ContractSubscriptionRecord | null {
    return this.entries.get(address) ?? null;
  }

  /** All registered configurations, in registration order. */
  list(): ContractSubscriptionRecord[] {
    return Array.from(this.entries.values()).map((record) => ({
      ...record,
      events: [...record.events],
    }));
  }

  /**
   * The currently supported subscription model: contract configs the listener
   * must poll. Consumers snapshot this per polling cycle so API registrations
   * take effect on the next cycle.
   */
  getContractConfigs(): ContractConfig[] {
    return Array.from(this.entries.values()).map((record) => ({
      address: record.address,
      events: [...record.events],
      ...(record.userId !== undefined ? { userId: record.userId } : {}),
      ...(record.retentionPeriodMs !== undefined
        ? { retentionPeriodMs: record.retentionPeriodMs }
        : {}),
      ...(record.retentionDays !== undefined ? { retentionDays: record.retentionDays } : {}),
    }));
  }

  /** Number of registered configurations. */
  count(): number {
    return this.entries.size;
  }

  private registerValidated(
    config: ContractConfig,
    source: ContractSubscriptionSource,
  ): ContractSubscriptionRecord {
    const existing = this.entries.get(config.address);
    if (existing) {
      if (source === 'api') {
        throw new ContractSubscriptionConflictError(config.address, existing);
      }
      return existing;
    }

    const record = toRecord(config, source, this.now);
    this.entries.set(config.address, record);
    logger.info('Contract subscription registered', {
      contractAddress: record.address,
      source: record.source,
    });
    return { ...record, events: [...record.events] };
  }

  /**
   * Validate an untrusted registration payload using the same rules the
   * boot-time `CONTRACT_ADDRESSES` validation enforces.
   */
  private validate(input: unknown): ContractConfig {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new ValidationError({
        field: 'body',
        message: 'must be a JSON object with address and events',
      });
    }

    const body = input as Record<string, unknown>;
    const v = new InputValidator();

    v.check(
      isValidStellarContractId(
        typeof body.address === 'string' ? body.address.trim() : body.address,
      ),
      'address',
      'must be a valid Stellar contract address (56 characters starting with "C")',
    );

    const events = body.events;
    v.check(
      Array.isArray(events) && events.length > 0 && events.every((e) => isNonEmptyString(e)),
      'events',
      'must be a non-empty array of event name strings (use "*" for all events)',
    );

    if (body.userId !== undefined) {
      v.check(isNonEmptyString(body.userId), 'userId', 'must be a non-empty string when provided');
    }
    if (body.retentionDays !== undefined) {
      v.check(
        isPositiveInteger(body.retentionDays),
        'retentionDays',
        'must be a positive integer when provided',
      );
    }
    if (body.retentionPeriodMs !== undefined) {
      v.check(
        isPositiveInteger(body.retentionPeriodMs),
        'retentionPeriodMs',
        'must be a positive integer when provided',
      );
    }

    v.throwIfInvalid();

    return {
      address: (body.address as string).trim(),
      events: (events as unknown[]).map((event) => (event as string).trim()),
      ...(isNonEmptyString(body.userId) ? { userId: (body.userId as string).trim() } : {}),
      ...(body.retentionDays !== undefined ? { retentionDays: body.retentionDays as number } : {}),
      ...(body.retentionPeriodMs !== undefined
        ? { retentionPeriodMs: body.retentionPeriodMs as number }
        : {}),
    };
  }
}
