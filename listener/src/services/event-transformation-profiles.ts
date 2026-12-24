/**
 * Contract-specific event transformation profiles (#1303 / #1304).
 *
 * Profiles let operators enrich or reshape the decoded event payload per
 * contract before it is exposed to API/SSE consumers. Transformation is
 * strictly non-destructive: the original event and `rawPayload` remain
 * untouched, transformed output is additive, and a profile failure falls back
 * to the original event instead of dropping it.
 */

import logger from '../utils/logger';

export interface TransformableEvent {
  eventId: string;
  contractAddress: string;
  eventName: string | null;
  ledger: number;
  type: string;
  topic: string[];
  value: string;
  txHash?: string;
}

export interface EventTransformationContext {
  contractAddress: string;
  eventId: string;
  eventName: string | null;
  network?: string;
}

export type EventTransformFunction = (
  event: Readonly<TransformableEvent>,
  context: EventTransformationContext,
) => Record<string, unknown> | null | undefined;

export interface EventTransformationProfile {
  id: string;
  /** Contract address this profile applies to. */
  contractId: string;
  name?: string;
  description?: string;
  enabled?: boolean;
  /** Lower values run first. Defaults to 100. */
  priority?: number;
  transform: EventTransformFunction;
}

export interface EventTransformationError {
  profileId: string;
  message: string;
}

export interface EventTransformationSummary {
  applied: boolean;
  fallback: boolean;
  profileIds: string[];
  errors: EventTransformationError[];
}

export interface EventTransformationResult {
  event: TransformableEvent;
  transformedPayload: Record<string, unknown> | null;
  applied: boolean;
  fallback: boolean;
  profileIds: string[];
  errors: EventTransformationError[];
  summary: EventTransformationSummary;
}

interface StoredProfile {
  profile: EventTransformationProfile;
  order: number;
}

function normalizeContract(value: string): string {
  return value.trim();
}

function cloneEvent(event: TransformableEvent): TransformableEvent {
  return {
    ...event,
    topic: Array.isArray(event.topic) ? [...event.topic] : [],
  };
}

function summarize(
  profileIds: string[],
  errors: EventTransformationError[],
  fallback: boolean,
): EventTransformationSummary {
  return {
    applied: profileIds.length > 0 && !fallback,
    fallback,
    profileIds: [...profileIds],
    errors: errors.map((error) => ({ ...error })),
  };
}

/**
 * In-memory registry and executor for contract-specific transformation
 * profiles. Profiles may be registered from configuration or tests and are
 * executed in priority order (then registration order) for matching events.
 */
export class EventTransformationProfileService {
  private readonly profiles = new Map<string, StoredProfile>();
  private nextOrder = 0;

  register(profile: EventTransformationProfile): this {
    if (!profile || typeof profile.id !== 'string' || profile.id.trim() === '') {
      throw new Error('Transformation profile id is required');
    }
    if (typeof profile.contractId !== 'string' || profile.contractId.trim() === '') {
      throw new Error('Transformation profile contractId is required');
    }
    if (typeof profile.transform !== 'function') {
      throw new Error('Transformation profile transform must be a function');
    }
    const id = profile.id.trim();
    this.profiles.set(id, {
      profile: {
        ...profile,
        id,
        contractId: normalizeContract(profile.contractId),
      },
      order: this.nextOrder++,
    });
    return this;
  }

  /** Alias with a more explicit name for callers registering from config. */
  registerProfile(profile: EventTransformationProfile): this {
    return this.register(profile);
  }

  registerMany(profiles: EventTransformationProfile[]): this {
    for (const profile of profiles) this.register(profile);
    return this;
  }

  unregister(id: string): boolean {
    return this.profiles.delete(id.trim());
  }

  clear(): void {
    this.profiles.clear();
    this.nextOrder = 0;
  }

  getProfile(id: string): EventTransformationProfile | undefined {
    return this.profiles.get(id.trim())?.profile;
  }

  listProfiles(): EventTransformationProfile[] {
    return [...this.profiles.values()].map((entry) => entry.profile);
  }

  getProfilesForContract(contractAddress: string): EventTransformationProfile[] {
    const contract = normalizeContract(contractAddress);
    return [...this.profiles.values()]
      .filter((entry) => entry.profile.contractId === contract && entry.profile.enabled !== false)
      .sort(
        (a, b) =>
          (a.profile.priority ?? 100) - (b.profile.priority ?? 100) || a.order - b.order,
      )
      .map((entry) => entry.profile);
  }

  transform(
    event: TransformableEvent,
    context: Partial<EventTransformationContext> = {},
  ): EventTransformationResult {
    const original = cloneEvent(event);
    const profiles = this.getProfilesForContract(original.contractAddress);
    if (profiles.length === 0) {
      const summary = summarize([], [], false);
      return {
        event: original,
        transformedPayload: null,
        applied: false,
        fallback: false,
        profileIds: [],
        errors: [],
        summary,
      };
    }

    const profileIds: string[] = [];
    const errors: EventTransformationError[] = [];
    const transformed: Record<string, unknown> = {};
    const transformContext: EventTransformationContext = {
      contractAddress: original.contractAddress,
      eventId: original.eventId,
      eventName: original.eventName,
      network: context.network,
    };

    for (const profile of profiles) {
      try {
        // Pass a fresh clone and freeze it so a profile can never mutate the
        // preserved original event or affect the next profile's input.
        const profileInput = Object.freeze(cloneEvent(original));
        const output = profile.transform(profileInput, transformContext);
        if (output === undefined || output === null) {
          profileIds.push(profile.id);
          continue;
        }
        if (typeof output !== 'object' || Array.isArray(output)) {
          throw new Error('Transformation profile must return an object');
        }
        Object.assign(transformed, output);
        profileIds.push(profile.id);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push({ profileId: profile.id, message });
        logger.warn('Event transformation profile failed; falling back to original event', {
          profileId: profile.id,
          contractAddress: original.contractAddress,
          eventId: original.eventId,
          error: message,
        });
      }
    }

    const fallback = errors.length > 0;
    if (fallback) {
      const summary = summarize(profileIds, errors, true);
      return {
        event: original,
        transformedPayload: null,
        applied: false,
        fallback: true,
        profileIds,
        errors,
        summary,
      };
    }

    const summary = summarize(profileIds, [], false);
    return {
      event: cloneEvent(original),
      transformedPayload: transformed,
      applied: profileIds.length > 0,
      fallback: false,
      profileIds,
      errors: [],
      summary,
    };
  }

  /** Alias for `transform`, returning the same non-destructive result. */
  apply(
    event: TransformableEvent,
    context: Partial<EventTransformationContext> = {},
  ): EventTransformationResult {
    return this.transform(event, context);
  }
}

export const eventTransformationProfiles = new EventTransformationProfileService();

export function resetEventTransformationProfiles(): void {
  eventTransformationProfiles.clear();
}
