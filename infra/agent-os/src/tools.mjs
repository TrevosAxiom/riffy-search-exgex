import { outputValidator, validateTool } from './contracts.mjs';
import { Unavailable } from './errors.mjs';

// Fixed, code-owned read adapters only; executable registration is never a model tool.
export function readTool({ id, permission, inputSchema, outputSchema, authorize, execute, fallbackExecute,
  namespace, version = 1, owner, executionEndpoint, timeoutMs = 6000, available = true }) {
  if (!/^[a-z][a-z0-9_.-]{1,80}$/.test(id) || typeof permission !== 'string') throw Error('Invalid tool descriptor');
  const contract = { id, permission, namespace, version, owner, executionEndpoint, timeoutMs, available,
    approval: 'none', risk: 'read', maxAttempts: fallbackExecute ? 2 : 1, idempotency: 'read-only',
    inputSchema: structuredClone(inputSchema), outputSchema: structuredClone(outputSchema) };
  validateTool(contract);
  return Object.freeze({ id, permission, risk: 'read', contract,
    validateInput: outputValidator(inputSchema), validateOutput: outputValidator(outputSchema),
    authorize, execute: async (input, actor, signal) => {
      try { return await execute(structuredClone(input), structuredClone(actor), signal); }
      catch (error) {
        signal?.throwIfAborted();
        if (!(error instanceof Unavailable) || typeof fallbackExecute !== 'function') throw error;
        return fallbackExecute(structuredClone(input), structuredClone(actor), signal);
      }
    },
  });
}
