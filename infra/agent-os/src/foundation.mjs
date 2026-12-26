import { Runtime } from './runtime.mjs';
import { GroqGateway, QuotaGate } from './groq.mjs';
import { createBudgetPolicy } from './budget-policy.mjs';
import { validateRegistry } from './agents.mjs';
import { validateModel, validateTool } from './contracts.mjs';
import { isLocalSharedResolver, requireLocal } from './secrets.mjs';

// Assembly uses trusted adapters only; no public HTTP endpoint or auto-migration.
export function createFoundation({ registry, models, secrets, tools, ledger, fallback,
  organizationLimits, enabled = false, fetchImpl, now = Date.now, outputSchema, configStore, audit, environment = 'production', onDiagnostic }) {
  if (!['local', 'production'].includes(environment)) throw Error('Invalid execution environment');
  if (isLocalSharedResolver(secrets)) requireLocal(environment);
  validateRegistry(registry);
  for (const tool of tools) validateTool(tool.contract);
  for (const policy of models) validateModel(policy, now());
  const routes = models.map(m => `${m.accountRef}:${m.id}`);
  if (new Set(routes).size !== routes.length) throw Error('Duplicate model policy');
  if (!ledger?.reserve || !ledger.settle || !ledger.markUnknown) throw Error('Durable ledger required');
  if (enabled && (!configStore?.read || !audit?.append)) throw Error('Enabled gateway requires configuration guard and audit');
  for (const agent of registry.filter(a => a.enabled)) {
    if (!agent.models?.length || agent.models.some(id => !models.some(p => p.id === id && p.accountRef === agent.accountRef))) {
      throw Error('Approved model policy required for each enabled agent');
    }
  }
  const snapshot = structuredClone(registry);
  const gateway = new GroqGateway({ registry: snapshot, models, secrets,
    quota: new QuotaGate({ limits: organizationLimits, now }), enabled, fetchImpl, now, outputSchema,
    allowLocalShared: environment === 'local' });
  const budget = createBudgetPolicy({ ledger, models, now, outputSchema });
  return new Runtime({ registry: snapshot, tools, secrets, budget, fallback, audit, onDiagnostic,
    guard: configStore ? async ({ agent }) => {
      const latest = (await configStore.read()).agents.find(a => a.id === agent.id);
      return latest?.enabled === true && latest.version === agent.version;
    } : undefined,
    provider: request => gateway.complete(request),
    catalogue: (model, account, options) => gateway.catalogue(model, account, options),
  });
}
