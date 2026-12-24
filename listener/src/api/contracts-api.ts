/**
 * Contract Subscription Registry API routes (#1317).
 *
 *   GET   /api/contracts             List registered contract monitoring configurations
 *   POST  /api/contracts             Register a new contract monitoring configuration
 *   GET   /api/contracts/:address     Retrieve one registered configuration
 *
 * Registration is scoped (`notifications:write`); retrieval requires
 * `notifications:read`. Registering an already-supported contract address is
 * rejected with `409 CONFLICT` carrying the existing registration, so a
 * duplicate can never silently overwrite monitoring configuration.
 */

import http from 'http';
import logger from '../utils/logger';
import { sendErr, sendJson, sendOk, ErrorCode } from '../utils/response';
import { validateContentType } from '../middleware/content-type';
import {
  ValidationError,
  isValidStellarContractId,
  validationErrorBody,
} from '../utils/validation';
import { authorizeRequest, type ApiKeyEntry } from './api-key-auth';
import { type ApiCredentialService } from '../services/api-credential-service';
import {
  ContractSubscriptionConflictError,
  ContractSubscriptionRegistry,
} from '../services/contract-subscription-registry';

export interface ContractRoutesDeps {
  contractRegistry?: ContractSubscriptionRegistry | null;
  credentialService?: ApiCredentialService | null;
  apiKeys?: ApiKeyEntry[];
}

const COLLECTION_PATH = '/api/contracts';
const ITEM_PATTERN = /^\/api\/contracts\/([^/]+)$/;

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString();
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function handleContractRouteError(res: http.ServerResponse, error: unknown): void {
  if (error instanceof ContractSubscriptionConflictError) {
    sendErr(
      res,
      409,
      `Contract ${error.address} is already registered for monitoring`,
      ErrorCode.CONFLICT,
      { existing: error.existing },
    );
    return;
  }
  if (error instanceof ValidationError) {
    sendJson(res, 400, validationErrorBody(error));
    return;
  }
  logger.error('Contract registry route error', { error });
  sendErr(res, 500, 'Internal server error', ErrorCode.INTERNAL_ERROR);
}

/**
 * Handles `/api/contracts` routes. Resolves `true` when the request matched
 * the `/api/contracts` prefix and a response was sent.
 */
export async function handleContractRoutes(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  deps: ContractRoutesDeps,
): Promise<boolean> {
  const path = url.pathname;
  const itemMatch = ITEM_PATTERN.exec(path);
  const isCollection = path === COLLECTION_PATH;

  if (!isCollection && !itemMatch && !path.startsWith(`${COLLECTION_PATH}/`)) {
    return false;
  }

  res.setHeader('Cache-Control', 'no-store');

  const requiredScope = req.method === 'POST' ? 'notifications:write' : 'notifications:read';
  const auth = await authorizeRequest(req, {
    apiKeys: deps.apiKeys,
    credentialService: deps.credentialService,
    requiredScopes: [requiredScope],
  });
  if (!auth.allowed) {
    if (auth.status === 401) res.setHeader('WWW-Authenticate', 'ApiKey header="X-API-Key"');
    sendErr(res, auth.status, auth.message, auth.code, auth.details);
    return true;
  }

  const registry = deps.contractRegistry;
  if (!registry) {
    sendErr(
      res,
      503,
      'Contract subscription registry is not configured',
      ErrorCode.SERVICE_UNAVAILABLE,
    );
    return true;
  }

  if (isCollection) {
    if (req.method === 'GET') {
      const contracts = registry.list();
      sendOk(res, 200, { count: contracts.length, contracts });
      return true;
    }
    if (req.method === 'POST') {
      if (!validateContentType(req, res, ['application/json'])) return true;
      let body: unknown;
      try {
        body = await readJsonBody(req);
      } catch {
        sendErr(res, 400, 'Request body must be valid JSON.', ErrorCode.PARSE_ERROR);
        return true;
      }
      try {
        const registered = registry.register(body);
        sendJson(res, 201, { success: true, data: registered });
        logger.info('Contract monitoring configuration registered via API', {
          contractAddress: registered.address,
        });
      } catch (error) {
        handleContractRouteError(res, error);
      }
      return true;
    }
    res.setHeader('Allow', 'GET, POST');
    sendErr(res, 405, `Method ${req.method} not allowed`, ErrorCode.METHOD_NOT_ALLOWED);
    return true;
  }

  if (itemMatch) {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      sendErr(res, 405, `Method ${req.method} not allowed`, ErrorCode.METHOD_NOT_ALLOWED);
      return true;
    }
    const address = decodeURIComponent(itemMatch[1]);
    if (!isValidStellarContractId(address)) {
      sendErr(res, 400, 'Invalid contract address', ErrorCode.BAD_REQUEST);
      return true;
    }
    const contract = registry.get(address);
    if (!contract) {
      sendErr(res, 404, 'Contract configuration not found', ErrorCode.NOT_FOUND);
      return true;
    }
    sendOk(res, 200, contract);
    return true;
  }

  sendErr(res, 404, 'Not found', ErrorCode.NOT_FOUND);
  return true;
}
