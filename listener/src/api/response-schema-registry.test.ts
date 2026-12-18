/**
 * Tests for ResponseSchemaRegistry
 *
 * Coverage:
 * - Schema registration, updates, and deregistration
 * - resolveSchema returns correct schema or undefined
 * - Schema identifiers are discoverable (list, search, filter by version/tag)
 * - Response versions are associated with correct structures
 * - Input validation and error handling
 * - Singleton lifecycle (get, set, reset)
 * - Schema catalog generation with correct aggregations
 * - Deprecation tracking and previous version history
 */

import {
  ResponseSchemaRegistry,
  getResponseSchemaRegistry,
  resetResponseSchemaRegistry,
  setResponseSchemaRegistry,
  type EndpointSchema,
  type FieldSchema,
  type SchemaCatalog,
} from './response-schema-registry';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Common field schemas for reuse across tests. */
const FIELD_ID: FieldSchema = {
  name: 'id',
  type: 'string',
  required: true,
  description: 'Unique identifier',
  example: '550e8400-e29b-41d4-a716-446655440000',
};

const FIELD_SUCCESS: FieldSchema = {
  name: 'success',
  type: 'boolean',
  required: true,
  description: 'Request was successful',
  example: true,
};

const FIELD_DATA: FieldSchema = {
  name: 'data',
  type: 'object',
  required: false,
  description: 'Response data payload',
};

const FIELD_ERROR: FieldSchema = {
  name: 'error',
  type: 'object',
  required: false,
  description: 'Error details if request failed',
};

const FIELD_MESSAGE: FieldSchema = {
  name: 'message',
  type: 'string',
  required: true,
  description: 'Error message',
  example: 'Invalid request',
};

/** Sample endpoint schema for GET /api/events. */
function makeEventSchema(version = 'v1'): EndpointSchema {
  return {
    endpoint: 'GET /api/events',
    version,
    description: 'Retrieve all events from the notification contract',
    responseEnvelope: 'standard',
    successShape: {
      statusCodes: [200],
      fields: [
        FIELD_SUCCESS,
        {
          name: 'data',
          type: 'array',
          required: true,
          items: [
            { name: 'id', type: 'string', required: true },
            { name: 'timestamp', type: 'number', required: true },
            { name: 'category', type: 'string', required: true },
          ],
        },
      ],
      example: {
        success: true,
        data: [
          { id: 'evt-1', timestamp: 1704067200000, category: 'notification' },
        ],
      },
    },
    errorShape: {
      statusCodes: [500],
      fields: [FIELD_SUCCESS, FIELD_ERROR],
      example: { success: false, error: { message: 'Internal server error' } },
    },
    registeredAt: '2026-01-01T00:00:00Z',
    tags: ['events', 'notifications'],
  };
}

/** Sample endpoint schema for POST /api/notifications. */
function makeNotificationSchema(version = 'v1'): EndpointSchema {
  return {
    endpoint: 'POST /api/notifications',
    version,
    description: 'Create a new notification',
    responseEnvelope: 'standard',
    successShape: {
      statusCodes: [201],
      fields: [
        FIELD_SUCCESS,
        {
          name: 'data',
          type: 'object',
          required: true,
          items: [
            { name: 'id', type: 'string', required: true },
            { name: 'created_at', type: 'string', required: true },
          ],
        },
      ],
      example: {
        success: true,
        data: { id: 'notif-42', created_at: '2026-01-15T10:30:00Z' },
      },
    },
    errorShape: {
      statusCodes: [400, 429, 500],
      fields: [FIELD_SUCCESS, FIELD_ERROR],
    },
    registeredAt: '2026-01-01T00:00:00Z',
    tags: ['notifications', 'admin'],
  };
}

/** Minimal valid schema. */
function makeMinimalSchema(endpoint = 'GET /test'): EndpointSchema {
  return {
    endpoint,
    version: 'v1',
    description: 'Test endpoint',
    responseEnvelope: 'standard',
    successShape: {
      statusCodes: [200],
      fields: [FIELD_SUCCESS],
    },
    errorShape: {
      statusCodes: [500],
      fields: [FIELD_SUCCESS, FIELD_ERROR],
    },
    registeredAt: '2026-01-01T00:00:00Z',
  };
}

// ---------------------------------------------------------------------------
// Tests: Registration
// ---------------------------------------------------------------------------

describe('ResponseSchemaRegistry', () => {
  let registry: ResponseSchemaRegistry;

  beforeEach(() => {
    resetResponseSchemaRegistry();
    registry = new ResponseSchemaRegistry();
  });

  afterEach(() => {
    resetResponseSchemaRegistry();
  });

  describe('registration', () => {
    it('registers a valid endpoint schema', () => {
      const schema = makeEventSchema();
      registry.register('GET /api/events', schema);
      expect(registry.has('GET /api/events')).toBe(true);
    });

    it('throws when endpoint is missing', () => {
      expect(() => {
        registry.register('', makeMinimalSchema());
      }).toThrow(/endpoint must be a non-empty string/);
    });

    it('throws when endpoint is not a string', () => {
      expect(() => {
        registry.register(123 as any, makeMinimalSchema());
      }).toThrow(/endpoint must be a non-empty string/);
    });

    it('throws when endpoint is already registered', () => {
      const schema = makeEventSchema();
      registry.register('GET /api/events', schema);
      expect(() => {
        registry.register('GET /api/events', schema);
      }).toThrow(/already registered/);
    });

    it('throws when schema is invalid (missing endpoint)', () => {
      expect(() => {
        registry.register('GET /api/events', {
          ...makeMinimalSchema(),
          endpoint: '',
        });
      }).toThrow(/schema.endpoint must be a non-empty string/);
    });

    it('throws when responseEnvelope is invalid', () => {
      expect(() => {
        registry.register('GET /api/events', {
          ...makeMinimalSchema(),
          responseEnvelope: 'invalid' as any,
        });
      }).toThrow(/responseEnvelope must be one of/);
    });

    it('throws when successShape is missing', () => {
      expect(() => {
        registry.register('GET /api/events', {
          ...makeMinimalSchema(),
          successShape: undefined as any,
        });
      }).toThrow(/successShape.fields must be an array/);
    });

    it('throws when registeredAt is not an ISO date', () => {
      expect(() => {
        registry.register('GET /api/events', {
          ...makeMinimalSchema(),
          registeredAt: 'not-a-date',
        });
      }).toThrow(/registeredAt must be an ISO 8601 date string/);
    });

    it('supports chaining (register returns this)', () => {
      const result = registry.register('GET /api/events', makeEventSchema());
      expect(result).toBe(registry);
    });

    it('registerRequest registers request schema', () => {
      registry.registerRequest('GET /api/events', {
        endpoint: 'GET /api/events',
        querySchema: [
          {
            name: 'limit',
            type: 'number',
            required: false,
            description: 'Max results',
          },
        ],
      });
      expect(registry.resolveRequest('GET /api/events')).toBeDefined();
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Updates and deregistration
  // -------------------------------------------------------------------------

  describe('updates and deregistration', () => {
    it('updates an existing schema', () => {
      const v1 = makeEventSchema('v1');
      registry.register('GET /api/events', v1);

      const v2 = makeEventSchema('v2');
      registry.update('GET /api/events', v2);

      const updated = registry.resolve('GET /api/events')!;
      expect(updated.version).toBe('v2');
    });

    it('preserves previous version on update', () => {
      const v1 = makeEventSchema('v1');
      registry.register('GET /api/events', v1);

      const v2 = makeEventSchema('v2');
      registry.update('GET /api/events', v2);

      const updated = registry.resolve('GET /api/events')!;
      expect(updated.previousVersions).toBeDefined();
      expect(updated.previousVersions!.length).toBe(1);
      expect(updated.previousVersions![0].version).toBe('v1');
    });

    it('accumulates multiple previous versions on sequential updates', () => {
      registry.register('GET /api/events', makeEventSchema('v1'));
      registry.update('GET /api/events', makeEventSchema('v2'));
      registry.update('GET /api/events', makeEventSchema('v3'));

      const updated = registry.resolve('GET /api/events')!;
      expect(updated.previousVersions!.length).toBe(2);
      expect(updated.previousVersions![0].version).toBe('v2');
      expect(updated.previousVersions![1].version).toBe('v1');
    });

    it('throws when updating a non-existent schema', () => {
      expect(() => {
        registry.update('GET /api/nonexistent', makeMinimalSchema());
      }).toThrow(/not registered/);
    });

    it('deregisters an endpoint schema', () => {
      registry.register('GET /api/events', makeEventSchema());
      expect(registry.has('GET /api/events')).toBe(true);

      const removed = registry.deregister('GET /api/events');
      expect(removed).toBe(true);
      expect(registry.has('GET /api/events')).toBe(false);
    });

    it('returns false when deregistering non-existent endpoint', () => {
      const removed = registry.deregister('GET /api/nonexistent');
      expect(removed).toBe(false);
    });

    it('deregisters request schema', () => {
      registry.registerRequest('GET /api/events', {
        endpoint: 'GET /api/events',
      });
      expect(registry.resolveRequest('GET /api/events')).toBeDefined();

      registry.deregisterRequest('GET /api/events');
      expect(registry.resolveRequest('GET /api/events')).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Query and resolution
  // -------------------------------------------------------------------------

  describe('query and resolution', () => {
    beforeEach(() => {
      registry.register('GET /api/events', makeEventSchema('v1'));
      registry.register('POST /api/notifications', makeNotificationSchema('v1'));
    });

    it('resolveSchema returns the schema for an endpoint', () => {
      const schema = registry.resolve('GET /api/events');
      expect(schema).toBeDefined();
      expect(schema!.endpoint).toBe('GET /api/events');
      expect(schema!.version).toBe('v1');
    });

    it('resolveSchema returns undefined for unregistered endpoint', () => {
      expect(registry.resolve('GET /api/nonexistent')).toBeUndefined();
    });

    it('listEndpoints returns all endpoints sorted alphabetically', () => {
      registry.register('DELETE /api/events/:id', makeMinimalSchema('DELETE /api/events/:id'));
      const endpoints = registry.listEndpoints();
      expect(endpoints).toEqual([
        'DELETE /api/events/:id',
        'GET /api/events',
        'POST /api/notifications',
      ]);
    });

    it('listSchemas returns all schemas', () => {
      const schemas = registry.listSchemas();
      expect(schemas.length).toBe(2);
      expect(schemas.map((s) => s.endpoint)).toContain('GET /api/events');
      expect(schemas.map((s) => s.endpoint)).toContain('POST /api/notifications');
    });

    it('listByVersion filters by API version', () => {
      registry.register('GET /api/events', makeEventSchema('v2'));
      const v1Schemas = registry.listByVersion('v1');
      expect(v1Schemas.length).toBe(1);
      expect(v1Schemas[0].endpoint).toBe('POST /api/notifications');
    });

    it('listByTag returns endpoints with the specified tag', () => {
      const tagged = registry.listByTag('notifications');
      expect(tagged.length).toBe(2); // both have 'notifications' tag
      expect(tagged.map((s) => s.endpoint)).toContain('GET /api/events');
      expect(tagged.map((s) => s.endpoint)).toContain('POST /api/notifications');
    });

    it('listByTag returns empty array when tag is not used', () => {
      const tagged = registry.listByTag('nonexistent-tag');
      expect(tagged).toEqual([]);
    });

    it('has returns true for registered endpoints', () => {
      expect(registry.has('GET /api/events')).toBe(true);
      expect(registry.has('GET /api/nonexistent')).toBe(false);
    });

    it('getSupportedVersions returns sorted unique versions', () => {
      registry.register('GET /api/notifications', makeEventSchema('v2'));
      const versions = registry.getSupportedVersions();
      expect(versions).toContain('v1');
      expect(versions).toContain('v2');
      expect(versions.length).toBe(2);
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Active and deprecated schemas
  // -------------------------------------------------------------------------

  describe('active and deprecated schemas', () => {
    beforeEach(() => {
      const active = makeEventSchema();
      registry.register('GET /api/events', active);

      const deprecated = {
        ...makeNotificationSchema(),
        deprecatedSince: '2026-01-01T00:00:00Z',
      };
      registry.register('POST /api/notifications', deprecated);
    });

    it('listActive returns non-deprecated schemas', () => {
      const active = registry.listActive();
      expect(active.length).toBe(1);
      expect(active[0].endpoint).toBe('GET /api/events');
    });

    it('listDeprecated returns deprecated schemas', () => {
      const deprecated = registry.listDeprecated();
      expect(deprecated.length).toBe(1);
      expect(deprecated[0].endpoint).toBe('POST /api/notifications');
      expect(deprecated[0].deprecatedSince).toBe('2026-01-01T00:00:00Z');
    });

    it('listActive and listDeprecated combined equal listSchemas', () => {
      const active = registry.listActive();
      const deprecated = registry.listDeprecated();
      const all = registry.listSchemas();
      expect(active.length + deprecated.length).toBe(all.length);
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Search and discovery
  // -------------------------------------------------------------------------

  describe('search and discovery', () => {
    beforeEach(() => {
      registry.register('GET /api/events', makeEventSchema());
      registry.register('POST /api/events/bulk', makeMinimalSchema('POST /api/events/bulk'));
      registry.register('POST /api/notifications', makeNotificationSchema());
    });

    it('search finds endpoints by pattern', () => {
      const results = registry.search('/api/events');
      expect(results.length).toBe(2);
      expect(results.map((s) => s.endpoint)).toContain('GET /api/events');
      expect(results.map((s) => s.endpoint)).toContain('POST /api/events/bulk');
    });

    it('search is case-insensitive', () => {
      const results1 = registry.search('/api/events');
      const results2 = registry.search('/API/EVENTS');
      expect(results1.length).toBe(results2.length);
    });

    it('search returns empty array for non-matching pattern', () => {
      const results = registry.search('/api/nonexistent');
      expect(results).toEqual([]);
    });

    it('search can find by partial patterns', () => {
      const results = registry.search('notifications');
      expect(results.length).toBe(1);
      expect(results[0].endpoint).toBe('POST /api/notifications');
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Catalog generation
  // -------------------------------------------------------------------------

  describe('catalog generation', () => {
    beforeEach(() => {
      registry.register('GET /api/events', makeEventSchema('v1'));
      registry.register('POST /api/notifications', makeNotificationSchema('v1'));
      registry.register('GET /api/schedules', makeMinimalSchema('GET /api/schedules'));
      const deprecated = {
        ...makeMinimalSchema('DELETE /api/legacy'),
        deprecatedSince: '2025-07-01T00:00:00Z',
      };
      registry.register('DELETE /api/legacy', deprecated);
    });

    it('buildCatalog returns a valid SchemaCatalog', () => {
      const catalog = registry.buildCatalog();
      expect(catalog).toBeDefined();
      expect(catalog.totalSchemas).toBe(4);
    });

    it('buildCatalog counts active and deprecated schemas', () => {
      const catalog = registry.buildCatalog();
      expect(catalog.activeSchemas).toBe(3);
      expect(catalog.deprecatedSchemas).toBe(1);
    });

    it('buildCatalog groups schemas by version', () => {
      const catalog = registry.buildCatalog();
      expect(catalog.byVersion['v1']).toBe(4);
    });

    it('buildCatalog indexes schemas by tag', () => {
      const catalog = registry.buildCatalog();
      expect(catalog.byTag['notifications']).toContain('GET /api/events');
      expect(catalog.byTag['notifications']).toContain('POST /api/notifications');
    });

    it('buildCatalog includes endpoint list with correct deprecation status', () => {
      const catalog = registry.buildCatalog();
      const legacyEntry = catalog.endpoints.find((e) => e.endpoint === 'DELETE /api/legacy');
      expect(legacyEntry).toBeDefined();
      expect(legacyEntry!.deprecated).toBe(true);
    });

    it('buildCatalog respects current version', () => {
      registry.setCurrentVersion('v2');
      const catalog = registry.buildCatalog();
      expect(catalog.currentVersion).toBe('v2');
    });

    it('buildCatalog includes supported versions', () => {
      registry.register('GET /api/v2test', makeEventSchema('v2'));
      const catalog = registry.buildCatalog();
      expect(catalog.supportedVersions).toContain('v1');
      expect(catalog.supportedVersions).toContain('v2');
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Singleton lifecycle
  // -------------------------------------------------------------------------

  describe('singleton lifecycle', () => {
    it('getResponseSchemaRegistry returns singleton', () => {
      resetResponseSchemaRegistry();
      const reg1 = getResponseSchemaRegistry();
      const reg2 = getResponseSchemaRegistry();
      expect(reg1).toBe(reg2);
    });

    it('setResponseSchemaRegistry replaces singleton', () => {
      resetResponseSchemaRegistry();
      const custom = new ResponseSchemaRegistry();
      setResponseSchemaRegistry(custom);
      expect(getResponseSchemaRegistry()).toBe(custom);
    });

    it('resetResponseSchemaRegistry clears singleton', () => {
      const reg1 = getResponseSchemaRegistry();
      reg1.register('GET /api/events', makeEventSchema());
      resetResponseSchemaRegistry();
      const reg2 = getResponseSchemaRegistry();
      expect(reg2).not.toBe(reg1);
      expect(reg2.has('GET /api/events')).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Clear and reset
  // -------------------------------------------------------------------------

  describe('clear and reset', () => {
    it('clear removes all registered schemas', () => {
      registry.register('GET /api/events', makeEventSchema());
      registry.register('POST /api/notifications', makeNotificationSchema());
      expect(registry.listSchemas().length).toBe(2);

      registry.clear();
      expect(registry.listSchemas().length).toBe(0);
      expect(registry.has('GET /api/events')).toBe(false);
    });

    it('clear also removes request schemas', () => {
      registry.registerRequest('GET /api/events', { endpoint: 'GET /api/events' });
      expect(registry.resolveRequest('GET /api/events')).toBeDefined();

      registry.clear();
      expect(registry.resolveRequest('GET /api/events')).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------------
  // Tests: Real-world scenarios
  // -------------------------------------------------------------------------

  describe('real-world scenarios', () => {
    it('supports versioned endpoint rollout (v1 → v2)', () => {
      const v1 = makeEventSchema('v1');
      registry.register('GET /api/events', v1);

      // Response structure changed in v2 (more fields, different shape)
      const v2 = {
        ...makeEventSchema('v2'),
        successShape: {
          ...makeEventSchema('v2').successShape,
          fields: [
            ...makeEventSchema('v2').successShape.fields,
            { name: 'timestamp', type: 'string', required: true },
          ],
        },
      };

      registry.update('GET /api/events', v2);

      const current = registry.resolve('GET /api/events')!;
      expect(current.version).toBe('v2');
      expect(current.previousVersions![0].version).toBe('v1');

      // Clients can examine previousVersions for backward compat info
      expect(current.previousVersions).toBeDefined();
    });

    it('supports deprecation tracking across multiple versions', () => {
      registry.register('GET /api/events', makeEventSchema('v1'));
      registry.update('GET /api/events', {
        ...makeEventSchema('v2'),
        deprecatedSince: '2026-06-01T00:00:00Z',
      });

      const schema = registry.resolve('GET /api/events')!;
      expect(schema.version).toBe('v2');
      expect(schema.deprecatedSince).toBe('2026-06-01T00:00:00Z');
      expect(schema.previousVersions![0].version).toBe('v1');
    });

    it('supports catalog export for client registration', () => {
      registry.register('GET /api/events', makeEventSchema('v1'));
      registry.register('POST /api/notifications', makeNotificationSchema('v1'));

      const catalog = registry.buildCatalog();

      // Client can use this to register/validate against expected schemas
      expect(catalog.totalSchemas).toBeGreaterThan(0);
      expect(catalog.endpoints).toBeDefined();
      expect(Array.isArray(catalog.endpoints)).toBe(true);
    });
  });
});
