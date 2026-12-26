import Ajv from 'ajv';

const ajv = new Ajv({ strict: true, allErrors: false, validateFormats: false, ownProperties: true });
const ref = { type: 'string', minLength: 1, maxLength: 128, pattern: '^[a-zA-Z0-9_./-]+$' };
const integer = maximum => ({ type: 'integer', minimum: 1, maximum });
export const agentSchema = {
  $id: 'rifnote.agent.v1', type: 'object', additionalProperties: false,
  required: ['schemaVersion', 'id', 'version', 'enabled', 'accountRef', 'secretRef', 'tools',
    'maxCalls', 'maxInputChars', 'maxOutputTokens', 'timeoutMs', 'maxDurationMs', 'maxEvidenceBytes',
    'instructions', 'models', 'memory', 'maxSteps', 'maxDelegationDepth'],
  properties: {
    schemaVersion: { const: 1 }, id: ref, version: integer(1000000), enabled: { type: 'boolean' },
    accountRef: ref, secretRef: ref, tools: { type: 'array', maxItems: 24, uniqueItems: true, items: ref },
    maxCalls: integer(6), maxInputChars: integer(50000), maxOutputTokens: integer(4096), timeoutMs: integer(15000),
    maxDurationMs: integer(120000), maxEvidenceBytes: integer(100000),
    instructions: { type: 'string', maxLength: 8000 },
    models: { type: 'array', maxItems: 4, uniqueItems: true, items: ref },
    memory: { enum: ['none', 'working'] },
    maxSteps: integer(16), maxDelegationDepth: { const: 0 },
  },
};

export const toolSchema = {
  $id: 'rifnote.tool.v1', type: 'object', additionalProperties: false,
  required: ['id','namespace','version','owner','executionEndpoint','permission','risk','approval',
    'timeoutMs','maxAttempts','idempotency','available','inputSchema','outputSchema'],
  properties: {
    id: ref, namespace: ref, version: integer(1000000), owner: { enum: ['wordpress','rss','agent-os'] },
    executionEndpoint: ref, permission: ref, risk: { const: 'read' }, approval: { const: 'none' },
    timeoutMs: integer(15000), maxAttempts: integer(2), idempotency: { const: 'read-only' },
    available: { type: 'boolean' }, inputSchema: { type: 'object' }, outputSchema: { type: 'object' },
  },
};

export const modelSchema = {
  $id: 'rifnote.model.v1', type: 'object', additionalProperties: false,
  required: ['id', 'provider', 'accountRef', 'organizationRef', 'contextTokens', 'maxOutputTokens',
    'capabilities', 'verifiedAt', 'validUntil', 'documentation', 'pricing', 'hostedTools'],
  properties: {
    id: ref, provider: { const: 'groq' }, accountRef: ref, organizationRef: ref,
    hostedTools: { const: false },
    reasoningEffort: { enum: ['low','medium','high'] },
    contextTokens: integer(10000000), maxOutputTokens: integer(1000000),
    capabilities: { type: 'array', uniqueItems: true, maxItems: 4,
      items: { enum: ['chat', 'json_schema', 'tools', 'streaming', 'reasoning'] } },
    verifiedAt: { type: 'string', maxLength: 40 }, validUntil: { type: 'string', maxLength: 40 },
    documentation: { type: 'string', pattern: '^https://console[.]groq[.]com/docs/', maxLength: 256 },
    pricing: { type: 'object', additionalProperties: false,
      required: ['version', 'inputMicrousdPerMillion', 'outputMicrousdPerMillion'],
      properties: { version: ref,
        inputMicrousdPerMillion: { type: 'integer', minimum: 0, maximum: 1000000000000 },
        outputMicrousdPerMillion: { type: 'integer', minimum: 0, maximum: 1000000000000 } } },
  },
};

const agentValidator = ajv.compile(agentSchema);
const modelValidator = ajv.compile(modelSchema);
const toolValidator = ajv.compile(toolSchema);
export function validateTool(value) {
  if (!toolValidator(value)) throw Error('Invalid tool contract');
}
export function validateAgent(value) {
  if (!agentValidator(value)) throw Error('Invalid agent configuration');
}
export function validateModel(value, now = Date.now()) {
  if (!modelValidator(value) || !value.capabilities.includes('chat') ||
      !Number.isFinite(Date.parse(value.verifiedAt)) || !Number.isFinite(Date.parse(value.validUntil)) ||
      Date.parse(value.verifiedAt) > now || Date.parse(value.validUntil) <= now ||
      Date.parse(value.validUntil) <= Date.parse(value.verifiedAt) ||
      value.maxOutputTokens > value.contextTokens ||
      (value.reasoningEffort && !value.capabilities.includes('reasoning'))) throw Error('Invalid or expired model policy');
}

// Only trusted, deployment-owned schemas can be compiled. Models cannot supply schemas.
export function outputValidator(schema) {
  return ajv.compile(structuredClone(schema));
}
