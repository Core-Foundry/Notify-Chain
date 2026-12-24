import { xdr } from '@stellar/stellar-sdk';
import { formatScValArray, formatScValValue } from '../utils/scval-format';
import { EventParseErrorCategory } from '../utils/event-utils';
import { normalizeSorobanEvent } from './event-normalization';
import {
  NormalizationRule,
  NormalizationRuleRegistry,
  getNormalizationRuleRegistry,
  setNormalizationRuleRegistry,
} from './event-normalization-rules';

const CONTRACT = 'CCONTRACTADDRESS';
const OTHER_CONTRACT = 'COTHERCONTRACT';

function rawEvent(name = 'notif_sched', overrides: Record<string, unknown> = {}) {
  return {
    id: 'event-1',
    type: 'contract',
    ledger: 100,
    txHash: 'abc123',
    topic: [xdr.ScVal.scvSymbol(name), xdr.ScVal.scvU32(7)],
    value: xdr.ScVal.scvU32(1),
    ...overrides,
  };
}

const renameTo = (id: string, eventName: string, scope: Partial<NormalizationRule> = {}) => ({
  id,
  map: () => ({ eventName }),
  ...scope,
});

function normalize(registry: NormalizationRuleRegistry, event = rawEvent(), contract = CONTRACT) {
  return normalizeSorobanEvent(event, { contractAddress: contract, rules: registry });
}

describe('NormalizationRuleRegistry (#1310)', () => {
  describe('registration', () => {
    it('registers, lists and unregisters rules', () => {
      const registry = new NormalizationRuleRegistry();
      registry.register(renameTo('a', 'A'));
      registry.register(renameTo('b', 'B'));

      expect(registry.list().map((rule) => rule.id)).toEqual(['a', 'b']);
      expect(registry.unregister('a')).toBe(true);
      expect(registry.unregister('missing')).toBe(false);
      expect(registry.size).toBe(1);
    });

    it('rejects a duplicate id, an empty id and a missing map function', () => {
      const registry = new NormalizationRuleRegistry();
      registry.register(renameTo('a', 'A'));

      expect(() => registry.register(renameTo('a', 'B'))).toThrow('already registered');
      expect(() => registry.register(renameTo(' ', 'B'))).toThrow('non-empty id');
      expect(() => registry.register({ id: 'x' } as unknown as NormalizationRule)).toThrow(
        'map function',
      );
    });

    it('exposes a replaceable process-wide registry that starts empty', () => {
      setNormalizationRuleRegistry(null);
      expect(getNormalizationRuleRegistry().size).toBe(0);
      const custom = new NormalizationRuleRegistry();
      setNormalizationRuleRegistry(custom);
      expect(getNormalizationRuleRegistry()).toBe(custom);
      setNormalizationRuleRegistry(null);
    });
  });

  describe('normalized output', () => {
    it('leaves events unchanged and adds no metadata when no rule matches', () => {
      const registry = new NormalizationRuleRegistry();
      registry.register(
        renameTo('other', 'NotificationScheduled', { contractAddress: OTHER_CONTRACT }),
      );

      const withRules = normalize(registry);
      const withoutRules = normalizeSorobanEvent(rawEvent(), { contractAddress: CONTRACT });

      expect(withRules).toEqual(withoutRules);
      expect(withRules.ok && withRules.event.normalization).toBeUndefined();
    });

    it('maps an alternate event name and recomputes the schema fields', () => {
      const registry = new NormalizationRuleRegistry();
      registry.register(
        renameTo('legacy-names', 'NotificationScheduled_v2', { eventNames: ['notif_sched'] }),
      );

      const result = normalize(registry);
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.event.eventName).toBe('NotificationScheduled_v2');
      expect(result.event.baseEventName).toBe('NotificationScheduled');
      expect(result.event.eventSchemaVersion).toBe(2);
      expect(result.event.normalization?.appliedRules).toEqual(['legacy-names']);
    });

    it('keeps the decoded values from before mapping in normalization.raw', () => {
      const registry = new NormalizationRuleRegistry();
      registry.register({
        id: 'name-in-second-topic',
        map: (event) => ({
          eventName: 'Moved',
          topic: [...event.topic].reverse(),
          value: 'mapped',
        }),
      });
      const event = rawEvent();

      const result = normalize(registry, event);
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.event.normalization?.raw).toEqual({
        eventName: 'notif_sched',
        topic: formatScValArray(event.topic),
        value: formatScValValue(event.value),
      });
      expect(result.event.topic).toEqual([...formatScValArray(event.topic)].reverse());
      expect(result.event.value).toBe('mapped');
    });

    it('scopes rules by contract address', () => {
      const registry = new NormalizationRuleRegistry();
      registry.register(renameTo('only-other', 'Other', { contractAddress: OTHER_CONTRACT }));

      const mine = normalize(registry, rawEvent(), CONTRACT);
      const theirs = normalize(registry, rawEvent(), OTHER_CONTRACT);

      expect(mine.ok && mine.event.eventName).toBe('notif_sched');
      expect(theirs.ok && theirs.event.eventName).toBe('Other');
    });

    it('runs matching rules in registration order, each seeing the previous output', () => {
      const registry = new NormalizationRuleRegistry();
      registry.register(renameTo('first', 'Intermediate'));
      registry.register({
        id: 'second',
        map: (event) => ({ eventName: `${event.eventName}Final` }),
      });

      const result = normalize(registry);
      expect(result.ok && result.event.eventName).toBe('IntermediateFinal');
      expect(result.ok && result.event.normalization?.appliedRules).toEqual(['first', 'second']);
    });

    it('matches eventNames against the name decoded from the RPC event', () => {
      const registry = new NormalizationRuleRegistry();
      registry.register(renameTo('first', 'Renamed'));
      registry.register(renameTo('only-original', 'Unexpected', { eventNames: ['Renamed'] }));

      const result = normalize(registry);
      expect(result.ok && result.event.eventName).toBe('Renamed');
    });

    it('never lets a rule change source identifiers', () => {
      const registry = new NormalizationRuleRegistry();
      registry.register({
        id: 'sneaky',
        map: () => ({ eventId: 'forged', ledger: 1, txHash: 'x' }),
      });

      const result = normalize(registry);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.event).toMatchObject({ eventId: 'event-1', ledger: 100, txHash: 'abc123' });
    });

    it('does not mutate the rule input', () => {
      const registry = new NormalizationRuleRegistry();
      registry.register({
        id: 'mutator',
        map: (event) => {
          (event.topic as string[]).push('extra');
          return {};
        },
      });

      const result = normalize(registry);
      expect(result.ok && result.event.topic).toEqual(formatScValArray(rawEvent().topic));
    });
  });

  describe('unrecognized fields and failures', () => {
    it('drops unrecognized fields by default and reports their names', () => {
      const registry = new NormalizationRuleRegistry();
      registry.register({
        id: 'extra',
        map: () => ({ eventName: 'Mapped', priority: 3, ledger: 5 }),
      });

      const result = normalize(registry);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.event.eventName).toBe('Mapped');
      expect(result.event.normalization?.unrecognizedFields).toEqual(['priority', 'ledger']);
      expect(result.event).not.toHaveProperty('priority');
    });

    it('fails normalization on an unrecognized field with the reject policy', () => {
      const registry = new NormalizationRuleRegistry('reject');
      registry.register({ id: 'extra', map: () => ({ priority: 3 }) });

      const result = normalize(registry);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.errors).toEqual([
        {
          category: EventParseErrorCategory.MalformedPayload,
          field: null,
          detail: 'Normalization rule "extra" set unrecognized field "priority"',
        },
      ]);
    });

    it.each([
      ['eventName', 42],
      ['topic', 'not-an-array'],
      ['topic', [1, 2]],
      ['value', { nested: true }],
    ])('fails when a rule sets %s to an invalid value', (field, value) => {
      const registry = new NormalizationRuleRegistry();
      registry.register({ id: 'bad', map: () => ({ [field]: value }) });

      const result = normalize(registry);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.errors[0].detail).toBe(
        `Normalization rule "bad" set "${field}" to an invalid value`,
      );
    });

    it('fails predictably when a rule throws or returns a non-object', () => {
      const throwing = new NormalizationRuleRegistry();
      throwing.register({
        id: 'boom',
        map: () => {
          throw new Error('secret detail');
        },
      });
      const notObject = new NormalizationRuleRegistry();
      notObject.register({ id: 'array', map: () => [] as unknown as Record<string, unknown> });

      const thrown = normalize(throwing);
      const array = normalize(notObject);

      expect(thrown.ok || thrown.errors[0].detail).toBe('Normalization rule "boom" threw');
      expect(array.ok || array.errors[0].detail).toBe(
        'Normalization rule "array" must return an object',
      );
    });
  });
});
