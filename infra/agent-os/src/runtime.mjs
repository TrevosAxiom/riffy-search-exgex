import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { validateRegistry } from './agents.mjs';
import { Unavailable } from './errors.mjs';

export { Unavailable } from './errors.mjs';

export function bounded(operation, timeoutMs, parentSignal) {
  const controller = new AbortController();
  const signal = parentSignal ? AbortSignal.any([controller.signal, parentSignal]) : controller.signal;
  let timer;
  let aborted;
  const timeout = new Promise((_, reject) => {
    aborted = () => reject(signal.reason ?? new Unavailable('Cancelled'));
    signal.addEventListener('abort', aborted, { once: true });
    timer = setTimeout(() => controller.abort(new Unavailable('Timeout')), timeoutMs);
  });
  return Promise.race([Promise.resolve().then(() => { signal.throwIfAborted(); return operation(signal); }), timeout])
    .finally(() => { clearTimeout(timer); signal.removeEventListener('abort', aborted); });
}

// Local-only ledger: production needs shared atomic reservations and durable usage.
export class LocalLedger {
  #spent = new Map();
  reserve(key, limit) {
    const used = this.#spent.get(key) ?? 0;
    if (used >= limit) throw Error('Call budget exhausted');
    this.#spent.set(key, used + 1);
  }
}

export class Runtime {
  #agents; #tools; #provider; #secrets; #catalogue; #fallback; #ledger; #budget; #guard; #audit; #diagnostic;
  constructor({ registry, tools, provider, secrets, catalogue, fallback, ledger, budget, guard, audit, onDiagnostic }) {
    validateRegistry(registry);
    this.#agents = structuredClone(registry);
    this.#tools = new Map();
    for (const tool of tools) {
      if (this.#tools.has(tool.id) || tool.risk !== 'read' ||
          typeof tool.validateInput !== 'function' || typeof tool.validateOutput !== 'function' ||
          typeof tool.execute !== 'function' || typeof tool.authorize !== 'function' ||
          typeof tool.permission !== 'string') throw Error('Invalid read-only tool');
      this.#tools.set(tool.id, Object.freeze({ ...tool }));
    }
    for (const a of registry.filter(a => a.enabled)) for (const id of a.tools) {
      if (!this.#tools.has(id)) throw Error(`Unregistered tool: ${id}`);
    }
    this.#provider = provider; this.#secrets = secrets; this.#catalogue = catalogue;
    this.#fallback = fallback; this.#ledger = ledger;
    if (budget && (typeof budget.plan !== 'function' || typeof budget.usage !== 'function' ||
        !budget.ledger)) throw Error('Invalid budget adapter');
    this.#budget = budget;
    this.#guard = guard ?? (async () => true);
    this.#audit = audit;
    this.#diagnostic = onDiagnostic;
  }

  async run({ agentId, actor, query, model, toolCalls = [], signal }) {
    const a = this.#agents.find(item => item.id === agentId);
    if (!a?.enabled) throw Error('Agent disabled');
    // Actor must be created by a trusted server adapter, not a public request body.
    if (typeof actor?.userId !== 'string' || !actor.userId || actor.userId.length > 128 ||
        typeof actor.tenantId !== 'string' || !actor.tenantId || actor.tenantId.length > 128 || !Array.isArray(actor.permissions) ||
        !actor.permissions.includes(`agents.execute.${agentId}`)) throw Error('Forbidden');
    if (typeof query !== 'string' || !query.trim() || query.length > a.maxInputChars ||
        !Array.isArray(toolCalls) || toolCalls.length > Math.min(3, a.maxSteps)) throw Error('Invalid request');
    if (a.models?.length && model && !a.models.includes(model)) throw Error('Unapproved model');
    const runId = randomUUID();
    const record = async (type, outcome) => bounded(() => this.#audit?.append({ runId, tenantId: actor.tenantId,
      userId: actor.userId, agentId: a.id, agentVersion: a.version, type, outcome }), a.timeoutMs);
    await record('run.started', 'started');
    try {
      const result = await bounded(s => this.#execute({ a, actor, query, model, toolCalls, signal: s, runId }), a.maxDurationMs ?? 30000, signal);
      await record('run.completed', result.mode);
      return result;
    } catch (error) {
      await record('run.failed', signal?.aborted ? 'cancelled' : 'failed');
      throw error;
    }
  }

  async #execute({ a, actor, query, model, toolCalls, signal, runId }) {
    const context = structuredClone(actor);
    if (await bounded(() => this.#guard({ agent: structuredClone(a), actor: structuredClone(context) }), a.timeoutMs, signal) !== true) {
      throw Error('Execution revoked');
    }
    const evidence = [];
    for (const call of toolCalls) {
      signal?.throwIfAborted();
      if (!call || typeof call.id !== 'string') throw Error('Invalid tool request');
      const tool = this.#tools.get(call.id);
      if (!tool || tool.contract?.available === false || !a.tools.includes(call.id) || !context.permissions.includes(tool.permission)) {
        throw Error('Tool forbidden');
      }
      const input = structuredClone(call.input);
      if (!tool.validateInput(input)) throw Error('Invalid tool input');
      if (await bounded(() => tool.authorize(structuredClone(context), structuredClone(input)), a.timeoutMs, signal) !== true) throw Error('Resource forbidden');
      const output = await bounded(s => tool.execute(input, structuredClone(context), s),
        Math.min(a.timeoutMs, tool.contract?.timeoutMs ?? a.timeoutMs), signal);
      if (!tool.validateOutput(output)) throw Error('Invalid tool output');
      evidence.push({ tool: tool.id, data: output });
      if (Buffer.byteLength(JSON.stringify(evidence), 'utf8') > (a.maxEvidenceBytes ?? 48000)) throw Error('Evidence limit exceeded');
    }
    const candidates = a.models?.length ? [model ?? a.models[0], ...a.models.filter(m => m !== (model ?? a.models[0]))] : [model];
    const started = Date.now();
    const attempts = Math.min(a.maxCalls, a.maxSteps - toolCalls.length);
    for (let attempt = 0; attempt < attempts; attempt++) {
      signal.throwIfAborted();
      const selected = candidates[attempt % candidates.length];
      try {
        const profile = await bounded(s => this.#catalogue(selected, a.accountRef, { signal: s }), a.timeoutMs, signal);
        if (!profile?.available || profile.provider !== 'groq' ||
            !Number.isSafeInteger(profile.maxOutputTokens) || profile.maxOutputTokens < a.maxOutputTokens) {
          throw new Unavailable('Model unavailable');
        }
        const text = await this.#infer({ a, context, query, evidence, model: selected,
          reservationId: attempt ? `${runId}_${attempt}` : runId, signal });
        return { runId, mode: 'model', text };
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof Unavailable)) throw error;
        if (this.#diagnostic) await bounded(() => this.#diagnostic({ agentId: a.id, attempt: attempt + 1,
          category: error.category, httpStatus: error.httpStatus, finishReason: error.finishReason }), a.timeoutMs, signal);
        if (attempt + 1 < attempts) {
          const delay = Math.max(error.retryAfterMs ?? 0, Math.min(2000, 100 * 2 ** attempt + Math.floor(Math.random() * 100)));
          if (delay + Date.now() - started >= (a.maxDurationMs ?? 30000) - 1000) break;
          await sleep(delay, undefined, { signal });
        }
      }
    }
    return this.#recover({ runId, query, evidence, context, signal, timeoutMs: a.timeoutMs });
  }

  async #infer({ a, context, query, evidence, model, reservationId, signal }) {
    let reservation;
    let dispatched = false;
    if (this.#budget) {
      const plan = await this.#budget.plan({ agent: structuredClone(a), actor: structuredClone(context),
        model, query, evidence: structuredClone(evidence) });
      signal.throwIfAborted();
      reservation = await this.#budget.ledger.reserve({ ...plan, id: reservationId });
      if (!reservation.dispatchAllowed) throw Error('Dispatch already reserved');
    } else {
      this.#ledger.reserve(`${context.tenantId}:${context.userId}:${a.id}`, a.maxCalls);
    }
    try {
      let binding;
      try { binding = await bounded(() => this.#secrets(a.secretRef), a.timeoutMs, signal); }
      catch { signal.throwIfAborted(); throw new Unavailable('Dedicated account unavailable'); }
      if (!binding || binding.accountRef !== a.accountRef || !binding.key) {
        throw new Unavailable('Dedicated account not configured');
      }
      signal?.throwIfAborted();
      if (await bounded(() => this.#guard({ agent: structuredClone(a), actor: structuredClone(context) }), a.timeoutMs, signal) !== true) {
        throw Error('Execution revoked');
      }
      dispatched = true;
      const result = await bounded(s => this.#provider({
        key: binding.key, accountRef: a.accountRef, model, query, evidence,
        maxOutputTokens: a.maxOutputTokens, signal: s, instructions: a.instructions ?? '',
      }), a.timeoutMs, signal);
      if (reservation) {
        const usage = await this.#budget.usage(result, { model, accountRef: a.accountRef });
        if (usage) await this.#budget.ledger.settle(reservationId, usage);
        else await this.#budget.ledger.markUnknown(reservationId);
      }
      signal?.throwIfAborted();
      if (typeof result?.text !== 'string' || !result.text.trim() || result.text.length > 50000) {
        throw new Unavailable('Invalid provider response');
      }
      return result.text;
    } catch (error) {
      if (reservation) {
        if (dispatched) {
          const knownUsage = error instanceof Unavailable && error.usage
            ? await this.#budget.usage({ usage: error.usage }, { model, accountRef: a.accountRef }) : null;
          if (knownUsage) await this.#budget.ledger.settle(reservationId, knownUsage);
          else await this.#budget.ledger.markUnknown(reservationId);
        }
        else await this.#budget.ledger.settle(reservationId, { tokens: 0, costMicrousd: 0 });
      }
      signal?.throwIfAborted();
      if (!(error instanceof Unavailable)) throw Error('Inference failed');
      throw error;
    }
  }

  async #recover({ runId, query, evidence, context, signal, timeoutMs }) {
    const result = await bounded(s => this.#fallback({ query, evidence, actor: context, signal: s }), timeoutMs, signal);
    if (typeof result?.text !== 'string' || result.text.length > 50000) throw Error('Invalid fallback');
    return { runId, mode: 'retrieval', text: result.text };
  }
}
