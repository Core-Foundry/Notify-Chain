import {
  EventTransformationProfileService,
  type TransformableEvent,
} from './event-transformation-profiles';

const baseEvent: TransformableEvent = {
  eventId: 'evt-1',
  contractAddress: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  eventName: 'transfer',
  ledger: 42,
  type: 'contract',
  topic: ['transfer'],
  value: '100',
  txHash: 'tx-1',
};

describe('EventTransformationProfileService', () => {
  it('applies profiles registered for the matching contract in priority order', () => {
    const service = new EventTransformationProfileService();
    service.register({
      id: 'second',
      contractId: baseEvent.contractAddress,
      priority: 20,
      transform: (event) => ({ amount: Number(event.value), seen: true }),
    });
    service.register({
      id: 'first',
      contractId: baseEvent.contractAddress,
      priority: 10,
      transform: (event) => ({ label: `${event.eventName}:${event.eventId}` }),
    });
    service.register({
      id: 'other-contract',
      contractId: 'CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
      transform: () => ({ wrong: true }),
    });

    const result = service.transform(baseEvent, { network: 'testnet' });

    expect(result.applied).toBe(true);
    expect(result.fallback).toBe(false);
    expect(result.profileIds).toEqual(['first', 'second']);
    expect(result.transformedPayload).toEqual({
      label: 'transfer:evt-1',
      amount: 100,
      seen: true,
    });
    expect(result.event).toEqual(baseEvent);
    expect(result.event).not.toBe(baseEvent);
  });

  it('returns a non-applied result when no profile matches the contract', () => {
    const service = new EventTransformationProfileService();
    service.register({
      id: 'matching',
      contractId: 'CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
      transform: () => ({ wrong: true }),
    });

    const result = service.transform(baseEvent);

    expect(result.applied).toBe(false);
    expect(result.fallback).toBe(false);
    expect(result.transformedPayload).toBeNull();
    expect(result.event).toEqual(baseEvent);
  });

  it('falls back to the original event when a profile throws and never mutates raw input', () => {
    const service = new EventTransformationProfileService();
    service.register({
      id: 'mutating',
      contractId: baseEvent.contractAddress,
      transform: (event) => ({ ok: true }),
    });
    service.register({
      id: 'failing',
      contractId: baseEvent.contractAddress,
      transform: () => {
        throw new Error('bad profile');
      },
    });

    const original = { ...baseEvent, topic: [...baseEvent.topic] };
    const result = service.transform(original);

    expect(result.applied).toBe(false);
    expect(result.fallback).toBe(true);
    expect(result.transformedPayload).toBeNull();
    expect(result.errors).toEqual([{ profileId: 'failing', message: 'bad profile' }]);
    expect(original).toEqual(baseEvent);
    expect(result.event).toEqual(baseEvent);
  });

  it('supports unregistering and disabling profiles', () => {
    const service = new EventTransformationProfileService();
    service.register({
      id: 'enabled',
      contractId: baseEvent.contractAddress,
      transform: () => ({ ok: true }),
    });
    service.register({
      id: 'disabled',
      contractId: baseEvent.contractAddress,
      enabled: false,
      transform: () => ({ disabled: true }),
    });

    expect(service.getProfilesForContract(baseEvent.contractAddress).map((p) => p.id)).toEqual([
      'enabled',
    ]);
    expect(service.unregister('enabled')).toBe(true);
    expect(service.transform(baseEvent).applied).toBe(false);
  });
});
