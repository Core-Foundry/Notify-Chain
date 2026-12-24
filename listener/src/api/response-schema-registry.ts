/**
 * API Response Schema Registry
 *
 * Provides a centralized, discoverable registry of response schemas for all API
 * endpoints. Consumers can inspect expected response shapes, versions, and field
 * structures without deploying or reading documentation.
 *
 * Problem Solved:
 * - As API response structures evolve, consumers need reliable discovery of
 *   expected response shapes.
 * - Different endpoints may return different data structures.
 * - Versioning breaks require coordination between client and server.
 *
 * Solution:
 * - Centralized schema registry associating each endpoint with its response type.
 * - Each schema includes field metadata (name, type, required, description).
 * - Schemas are versioned and tagged with API version and modification date.
 * - Discoverable via GET /api/schemas endpoint (introspection).
 * - Supports response envelope pattern (success: boolean, data: T, error: E).
 *
 * Usage Example:
 * ```ts
 * const registry = new ResponseSchemaRegistry();
 *
 * // Register a schema
 * registry.register('GET /api/events', {
 *   version: 'v1',
 *   description: 'List all events',
 *   responseEnvelope: 'standard',
 *   successShape: { ... },
 *   errorShape: { ... },
 * });
 *
 * // Discover schemas
 * const schema = registry.resolve('GET /api/events');
 * const allSchemas = registry.list();
 * const schemas = registry.listByVersion('v1');
 *
 * // Introspection
 * const catalog = registry.buildCatalog();
 * ```
 */

// ---------------------------------------------------------------------------
// Type definitions
// ---------------------------------------------------------------------------

/** Identifies the response envelope pattern used by an endpoint. */
export type ResponseEnvelopeType = 'standard' | 'paginated' | 'raw' | 'streaming';

/** Structural property metadata for a response object or field. */
export interface FieldSchema {
  /** Field name as it appears in the JSON response. */
  name: string;
  /** JavaScript/TypeScript type descriptor (e.g., 'string', 'number', 'Date'). */
  type: string;
  /** True if the field is always present in the response. */
  required: boolean;
  /** Optional description of the field's purpose. */
  description?: string;
  /** If type is 'object' or 'array', the schema of nested items. */
  items?: FieldSchema[];
  /** Example value for documentation/testing. */
  example?: unknown;
}

/** HTTP status codes and their associated response shapes. */
export interface StatusCodeSchema {
  /** HTTP status code (e.g., 200, 201, 400, 429, 500). */
  code: number;
  /** Short description of when this status is returned. */
  description: string;
  /** Field schema for this response (omitted for 204 No Content). */
  fields?: FieldSchema[];
}

/** Defines the shape of success responses for an endpoint. */
export interface SuccessResponseSchema {
  /** HTTP status code(s) on success. */
  statusCodes: number[];
  /** Fields returned when request succeeds. */
  fields: FieldSchema[];
  /** Example successful response (for testing/documentation). */
  example?: unknown;
}

/** Defines the shape of error responses. */
export interface ErrorResponseSchema {
  /** HTTP status code(s) on error. */
  statusCodes: number[];
  /** Error response field structure. */
  fields: FieldSchema[];
  /** Example error response. */
  example?: unknown;
}

/** Complete schema registration for a single endpoint. */
export interface EndpointSchema {
  /** HTTP method and path (e.g., 'GET /api/events', 'POST /api/notifications'). */
  endpoint: string;
  /** API version (e.g., 'v1', 'v2'). */
  version: string;
  /** Human-readable description of what the endpoint does. */
  description: string;
  /** Response envelope pattern used by this endpoint. */
  responseEnvelope: ResponseEnvelopeType;
  /** Shape of success response (data payload structure). */
  successShape: SuccessResponseSchema;
  /** Shape of error response. */
  errorShape: ErrorResponseSchema;
  /** ISO 8601 timestamp when this schema was registered or last updated. */
  registeredAt: string;
  /** Previous versions of this endpoint (for migration tracking). */
  previousVersions?: Array<{ version: string; registeredAt: string; description?: string }>;
  /** Tags for categorization (e.g., 'events', 'notifications', 'admin'). */
  tags?: string[];
  /** Deprecation status (empty string = active, ISO date = deprecated). */
  deprecatedSince?: string;
}

/** Request schema metadata. */
export interface RequestSchema {
  /** HTTP method and path pattern. */
  endpoint: string;
  /** Request body schema (if applicable). */
  bodySchema?: FieldSchema[];
  /** Query parameter schema. */
  querySchema?: FieldSchema[];
  /** URL path parameter schema. */
  pathSchema?: FieldSchema[];
}

/** Summary of all registered schemas (returned by buildCatalog). */
export interface SchemaCatalog {
  /** Current API version. */
  currentVersion: string;
  /** All supported API versions. */
  supportedVersions: string[];
  /** Total number of registered endpoint schemas. */
  totalSchemas: number;
  /** Number of active, non-deprecated schemas. */
  activeSchemas: number;
  /** Number of deprecated schemas. */
  deprecatedSchemas: number;
  /** Schemas grouped by version. */
  byVersion: Record<string, number>;
  /** Schemas grouped by tag. */
  byTag: Record<string, string[]>;
  /** Deprecation policy. */
  deprecationPolicy: {
    minDeprecationNoticeMonths: number;
    minSunsetNoticeMonths: number;
  };
  /** Registered endpoints list (abbreviated). */
  endpoints: Array<{
    endpoint: string;
    version: string;
    description: string;
    deprecated: boolean;
  }>;
}

// ---------------------------------------------------------------------------
// Registry implementation
// ---------------------------------------------------------------------------

/**
 * Central registry for API response schemas. Provides registration, resolution,
 * and introspection of endpoint response shapes.
 */
export class ResponseSchemaRegistry {
  private readonly schemas = new Map<string, EndpointSchema>();
  private readonly requestSchemas = new Map<string, RequestSchema>();
  private currentVersion = 'v1';

  // -------------------------------------------------------------------------
  // Registration
  // -------------------------------------------------------------------------

  /**
   * Register a new endpoint schema.
   *
   * @param endpoint - Endpoint identifier (e.g., 'GET /api/events')
   * @param schema - Complete endpoint schema definition
   * @throws {Error} if endpoint is already registered or schema is invalid
   */
  register(endpoint: string, schema: EndpointSchema): this {
    if (!endpoint || typeof endpoint !== 'string') {
      throw new Error(`ResponseSchemaRegistry: endpoint must be a non-empty string, got ${endpoint}`);
    }
    if (this.schemas.has(endpoint)) {
      throw new Error(
        `ResponseSchemaRegistry: endpoint '${endpoint}' is already registered. ` +
          `Call deregister() first or use update() to modify.`,
      );
    }
    this.validateSchema(schema);
    this.schemas.set(endpoint, schema);
    return this;
  }

  /**
   * Register a request schema for an endpoint.
   *
   * @param endpoint - Endpoint identifier
   * @param requestSchema - Request schema (body, query, path parameters)
   */
  registerRequest(endpoint: string, requestSchema: RequestSchema): this {
    if (!endpoint || typeof endpoint !== 'string') {
      throw new Error(`ResponseSchemaRegistry: endpoint must be a non-empty string`);
    }
    this.requestSchemas.set(endpoint, requestSchema);
    return this;
  }

  /**
   * Update an existing endpoint schema.
   * Preserves the previous version in the `previousVersions` array.
   */
  update(endpoint: string, schema: EndpointSchema): this {
    const existing = this.schemas.get(endpoint);
    if (!existing) {
      throw new Error(
        `ResponseSchemaRegistry: endpoint '${endpoint}' is not registered. ` +
          `Call register() first.`,
      );
    }
    this.validateSchema(schema);

    // Preserve previous version
    const previousVersions = existing.previousVersions ?? [];
    const newSchema: EndpointSchema = {
      ...schema,
      previousVersions: [
        {
          version: existing.version,
          registeredAt: existing.registeredAt,
          description: existing.description,
        },
        ...previousVersions,
      ],
    };

    this.schemas.set(endpoint, newSchema);
    return this;
  }

  /**
   * Remove a registered endpoint schema.
   *
   * @returns true if a schema was found and removed, false otherwise
   */
  deregister(endpoint: string): boolean {
    return this.schemas.delete(endpoint);
  }

  /**
   * Remove a registered request schema.
   */
  deregisterRequest(endpoint: string): boolean {
    return this.requestSchemas.delete(endpoint);
  }

  // -------------------------------------------------------------------------
  // Query
  // -------------------------------------------------------------------------

  /**
   * Resolve the schema for a specific endpoint.
   *
   * @returns the schema if found, undefined otherwise
   */
  resolve(endpoint: string): EndpointSchema | undefined {
    return this.schemas.get(endpoint);
  }

  /**
   * Resolve the request schema for a specific endpoint.
   */
  resolveRequest(endpoint: string): RequestSchema | undefined {
    return this.requestSchemas.get(endpoint);
  }

  /**
   * List all registered endpoint identifiers.
   *
   * @returns array of endpoint strings, sorted alphabetically
   */
  listEndpoints(): string[] {
    return Array.from(this.schemas.keys()).sort();
  }

  /**
   * List all registered schemas.
   *
   * @returns array of all endpoint schemas
   */
  listSchemas(): EndpointSchema[] {
    return Array.from(this.schemas.values());
  }

  /**
   * Filter schemas by API version.
   *
   * @returns schemas matching the specified version
   */
  listByVersion(version: string): EndpointSchema[] {
    return Array.from(this.schemas.values()).filter((s) => s.version === version);
  }

  /**
   * Filter schemas by tag.
   *
   * @returns endpoints that have the specified tag
   */
  listByTag(tag: string): EndpointSchema[] {
    return Array.from(this.schemas.values()).filter((s) => s.tags?.includes(tag));
  }

  /**
   * List active (non-deprecated) schemas.
   */
  listActive(): EndpointSchema[] {
    return Array.from(this.schemas.values()).filter((s) => !s.deprecatedSince);
  }

  /**
   * List deprecated schemas.
   */
  listDeprecated(): EndpointSchema[] {
    return Array.from(this.schemas.values()).filter((s) => s.deprecatedSince);
  }

  /**
   * Check if a schema exists for an endpoint.
   */
  has(endpoint: string): boolean {
    return this.schemas.has(endpoint);
  }

  /**
   * Get all registered API versions across all schemas.
   */
  getSupportedVersions(): string[] {
    const versions = new Set<string>();
    for (const schema of this.schemas.values()) {
      versions.add(schema.version);
    }
    return Array.from(versions).sort();
  }

  /**
   * Set the current API version (used in catalog output).
   */
  setCurrentVersion(version: string): this {
    this.currentVersion = version;
    return this;
  }

  // -------------------------------------------------------------------------
  // Introspection and Catalog
  // -------------------------------------------------------------------------

  /**
   * Build a comprehensive catalog describing all registered schemas.
   * Exposed at GET /api/schemas for client introspection.
   */
  buildCatalog(): SchemaCatalog {
    const all = Array.from(this.schemas.values());
    const active = all.filter((s) => !s.deprecatedSince);
    const deprecated = all.filter((s) => s.deprecatedSince);

    // Count by version
    const byVersion: Record<string, number> = {};
    for (const schema of all) {
      byVersion[schema.version] = (byVersion[schema.version] ?? 0) + 1;
    }

    // Index by tag
    const byTag: Record<string, string[]> = {};
    for (const schema of all) {
      if (schema.tags) {
        for (const tag of schema.tags) {
          if (!byTag[tag]) {
            byTag[tag] = [];
          }
          byTag[tag].push(schema.endpoint);
        }
      }
    }

    return {
      currentVersion: this.currentVersion,
      supportedVersions: this.getSupportedVersions(),
      totalSchemas: all.length,
      activeSchemas: active.length,
      deprecatedSchemas: deprecated.length,
      byVersion,
      byTag,
      deprecationPolicy: {
        minDeprecationNoticeMonths: 6,
        minSunsetNoticeMonths: 3,
      },
      endpoints: all.map((s) => ({
        endpoint: s.endpoint,
        version: s.version,
        description: s.description,
        deprecated: !!s.deprecatedSince,
      })),
    };
  }

  /**
   * Search schemas by endpoint path pattern.
   *
   * @param pattern - partial endpoint path (e.g., '/api/events', 'templates')
   * @returns matching schemas
   */
  search(pattern: string): EndpointSchema[] {
    const lowerPattern = pattern.toLowerCase();
    return Array.from(this.schemas.values()).filter((s) =>
      s.endpoint.toLowerCase().includes(lowerPattern),
    );
  }

  /**
   * Clear all registered schemas. Primarily useful in test teardowns.
   */
  clear(): void {
    this.schemas.clear();
    this.requestSchemas.clear();
  }

  // -------------------------------------------------------------------------
  // Validation
  // -------------------------------------------------------------------------

  private validateSchema(schema: EndpointSchema): void {
    if (!schema.endpoint || typeof schema.endpoint !== 'string') {
      throw new Error('ResponseSchemaRegistry: schema.endpoint must be a non-empty string');
    }
    if (!schema.version || typeof schema.version !== 'string') {
      throw new Error('ResponseSchemaRegistry: schema.version must be a non-empty string');
    }
    if (!schema.description || typeof schema.description !== 'string') {
      throw new Error('ResponseSchemaRegistry: schema.description must be a non-empty string');
    }
    if (!['standard', 'paginated', 'raw', 'streaming'].includes(schema.responseEnvelope)) {
      throw new Error(
        `ResponseSchemaRegistry: schema.responseEnvelope must be one of ` +
          `'standard', 'paginated', 'raw', 'streaming'`,
      );
    }
    if (!schema.successShape || !Array.isArray(schema.successShape.fields)) {
      throw new Error('ResponseSchemaRegistry: schema.successShape.fields must be an array');
    }
    if (!schema.errorShape || !Array.isArray(schema.errorShape.fields)) {
      throw new Error('ResponseSchemaRegistry: schema.errorShape.fields must be an array');
    }
    if (!schema.registeredAt || typeof schema.registeredAt !== 'string') {
      throw new Error('ResponseSchemaRegistry: schema.registeredAt must be an ISO 8601 date string');
    }
  }
}

// ---------------------------------------------------------------------------
// Module-level singleton
// ---------------------------------------------------------------------------

let _registry: ResponseSchemaRegistry | null = null;

/** Returns the module-level singleton registry, creating it on first call. */
export function getResponseSchemaRegistry(): ResponseSchemaRegistry {
  if (!_registry) {
    _registry = new ResponseSchemaRegistry();
  }
  return _registry;
}

/** Replace the singleton. Use in tests or during bootstrap. */
export function setResponseSchemaRegistry(registry: ResponseSchemaRegistry): void {
  _registry = registry;
}

/** Reset the singleton to `null`. Use in test teardowns. */
export function resetResponseSchemaRegistry(): void {
  _registry = null;
}
