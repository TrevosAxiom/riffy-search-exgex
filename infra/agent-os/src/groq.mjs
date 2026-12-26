import { setTimeout as sleep } from 'node:timers/promises';
import { validateModel, outputValidator } from './contracts.mjs';
import { buildMessages, inputTokenCeiling } from './budget-policy.mjs';
import { Unavailable } from './errors.mjs';
import { requireLocal } from './secrets.mjs';

// Process-local admission control. A single gateway process is required until Stage 2.
export class QuotaGate {
  #states = new Map();
  constructor({ limits, now = Date.now }) { this.limits = structuredClone(limits); this.now = now; }
  take(organizationRef, tokens = 0) {
    if (!Number.isSafeInteger(tokens) || tokens < 0) throw Error('Invalid quota estimate');
    const limits = this.limits[organizationRef];
    if (!limits || !['rpm', 'tpm', 'concurrency'].every(k => Number.isSafeInteger(limits[k]) && limits[k] > 0)) {
      throw Error('Organization limits not configured');
    }
    const time = this.now();
    let state = this.#states.get(organizationRef);
    if (!state) { state = { requests: [], active: 0, blockedUntil: 0 }; this.#states.set(organizationRef, state); }
    state.requests = state.requests.filter(r => r.time > time - 60000);
    if (state.blockedUntil > time || state.active >= limits.concurrency || state.requests.length >= limits.rpm ||
        state.requests.reduce((sum, r) => sum + r.tokens, 0) + tokens > limits.tpm) {
      throw new Unavailable('Organization quota unavailable', { retryAfterMs: Math.max(1000, state.blockedUntil - time) });
    }
    state.requests.push({ time, tokens }); state.active++;
    let released = false;
    return () => { if (!released) { state.active--; released = true; } };
  }
  cooldown(organizationRef, duration) {
    const s = this.#states.get(organizationRef);
    if (s) s.blockedUntil = Math.max(s.blockedUntil, this.now() + duration);
  }
}

export function retryDelay(value, now = Date.now()) {
  const seconds = Number(value);
  const ms = value && Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) && ms >= 0 ? Math.min(ms, 86400000) : 1000;
}

export class GroqGateway {
  #registry; #models; #secrets; #fetch; #cache = new Map(); #inflight = new Map(); #circuits = new Map();
  constructor({ registry, models, secrets, quota, fetchImpl = fetch, enabled = false, now = Date.now,
    timeoutMs = 6000, outputSchema, allowLocalShared = false }) {
    this.#registry = structuredClone(registry); this.#models = structuredClone(models);
    this.#secrets = secrets; this.quota = quota; this.#fetch = fetchImpl;
    this.enabled = enabled; this.now = now; this.timeoutMs = timeoutMs;
    this.allowLocalShared = allowLocalShared;
    if (outputSchema) { this.schema = structuredClone(outputSchema); this.validateOutput = outputValidator(outputSchema); }
  }

  #policy(model, accountRef) {
    if (this.enabled !== true) throw new Unavailable('Inference disabled');
    const agent = this.#registry.find(a => a.accountRef === accountRef);
    const policy = this.#models.find(p => p.id === model && p.accountRef === accountRef);
    if (!agent?.enabled || !agent.models?.includes(model) || !policy) throw Error('Unapproved model route');
    validateModel(policy, this.now());
    if (this.schema && !policy.capabilities.includes('json_schema')) throw Error('Structured output unsupported');
    return { agent, policy };
  }

  async #binding(agent, policy) {
    let binding;
    try { binding = await this.#secrets(agent.secretRef); }
    catch { throw new Unavailable('Dedicated account unavailable'); }
    if (binding?.credentialMode === 'local-shared') requireLocal(this.allowLocalShared ? 'local' : 'production');
    if (binding?.accountRef !== agent.accountRef || binding.organizationRef !== policy.organizationRef || !binding.key) {
      throw new Unavailable('Dedicated account unavailable');
    }
    return binding;
  }

  #catalogueKey(binding, accountRef) {
    return binding.credentialMode === 'local-shared' ? `local-shared:${binding.organizationRef}` : accountRef;
  }

  async #request(path, key, { signal, body } = {}) {
    const deadline = AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(this.timeoutMs)]);
    try {
      const response = await this.#fetch(`https://api.groq.com/openai/v1/${path}`, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: deadline,
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 429) throw new Unavailable('Provider rate limited', {
          retryAfterMs: retryDelay(response.headers.get('retry-after'), this.now()), category: 'rate-limit', httpStatus: 429,
        });
        if ([401, 403, 404, 408].includes(response.status) || response.status >= 500) {
          throw new Unavailable('Provider unavailable', { category: 'http-error', httpStatus: response.status });
        }
        throw Error('Provider rejected configuration');
      }
      if (Number(response.headers.get('content-length')) > 262144) {
        await response.body?.cancel(); throw new Unavailable('Response too large');
      }
      let size = 0; const chunks = [];
      if (!response.body) throw new Unavailable('Empty provider response');
      for await (const chunk of response.body) {
        deadline.throwIfAborted(); size += chunk.length;
        if (size > 262144) throw new Unavailable('Response too large');
        chunks.push(chunk);
      }
      try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { throw new Unavailable('Invalid provider response'); }
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof Unavailable) throw error;
      if (deadline.aborted || error instanceof TypeError) throw new Unavailable('Provider connection unavailable');
      // Do not expose provider response bodies, URLs with parameters or credentials.
      throw Error('Provider request failed');
    }
  }

  async catalogue(model, accountRef, { signal } = {}) {
    const { agent, policy } = this.#policy(model, accountRef);
    const binding = await this.#binding(agent, policy);
    const cacheKey = this.#catalogueKey(binding, accountRef);
    const cached = this.#cache.get(cacheKey);
    let ids;
    if (cached && cached.until > this.now()) ids = cached.ids;
    else {
      if (!this.#inflight.has(cacheKey)) {
        const task = (async () => {
          const release = this.quota.take(policy.organizationRef);
          try {
            const result = await this.#request('models', binding.key, { signal });
            if (!Array.isArray(result.data) || result.data.length > 2000) throw new Unavailable('Invalid model catalogue');
            const ids = new Set(result.data.filter(r => r.active !== false && typeof r.id === 'string').map(r => r.id));
            this.#cache.set(cacheKey, { ids, until: this.now() + 60000 }); return ids;
          } finally { release(); }
        })().finally(() => this.#inflight.delete(cacheKey));
        this.#inflight.set(cacheKey, task);
      }
      ids = await this.#inflight.get(cacheKey);
    }
    return { ...structuredClone(policy), available: ids.has(model) };
  }

  async complete({ accountRef, key, model, query, evidence, maxOutputTokens, signal, instructions = '' }) {
    const { agent, policy } = this.#policy(model, accountRef);
    const binding = await this.#binding(agent, policy);
    if (binding.key !== key || instructions !== (agent.instructions ?? '') ||
        !Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1 ||
        maxOutputTokens > Math.min(agent.maxOutputTokens, policy.maxOutputTokens)) throw Error('Invalid inference route');
    const catalogue = this.#cache.get(this.#catalogueKey(binding, accountRef));
    if (!catalogue || catalogue.until <= this.now() || !catalogue.ids.has(model)) throw new Unavailable('Model catalogue must be refreshed');
    const circuitKey = `${accountRef}:${model}`;
    const circuit = this.#circuits.get(circuitKey) ?? { failures: 0, until: 0 };
    if (circuit.until > this.now()) throw new Unavailable('Provider circuit open');
    const messages = buildMessages({ query, evidence, instructions });
    const inputCeiling = inputTokenCeiling(messages, this.schema);
    if (inputCeiling + maxOutputTokens > policy.contextTokens) throw Error('Context budget exceeded');
    const release = this.quota.take(policy.organizationRef, inputCeiling + maxOutputTokens);
    try {
      const result = await this.#request('chat/completions', key, { signal, body: {
        model, messages, max_completion_tokens: maxOutputTokens, stream: false,
        ...(policy.reasoningEffort ? { reasoning_effort: policy.reasoningEffort } : {}),
        ...(this.schema ? { response_format: { type: 'json_schema', json_schema: {
          name: 'rifnote_output', strict: true, schema: this.schema,
        } } } : {}),
      } });
      const u = result?.usage;
      const usage = u && [u.prompt_tokens, u.completion_tokens, u.total_tokens].every(n => Number.isSafeInteger(n) && n >= 0)
        && u.total_tokens === u.prompt_tokens + u.completion_tokens
        ? { promptTokens: u.prompt_tokens, completionTokens: u.completion_tokens, totalTokens: u.total_tokens } : null;
      const finishReason = result?.choices?.[0]?.finish_reason;
      const text = result?.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text.trim() || text.length > 50000 ||
          result.choices?.[0]?.message?.tool_calls?.length || result.choices?.[0]?.finish_reason !== 'stop') {
        throw new Unavailable('Invalid model output', { category: finishReason === 'length' ? 'incomplete-output' : 'invalid-output', finishReason, usage });
      }
      if (this.validateOutput) {
        let data;
        try { data = JSON.parse(text); } catch { throw new Unavailable('Invalid structured output'); }
        if (!this.validateOutput(data)) throw new Unavailable('Invalid structured output');
      }
      this.#circuits.delete(circuitKey);
      return { text, usage };
    } catch (error) {
      if (error instanceof Unavailable) {
        circuit.failures++;
        if (circuit.failures >= 2) circuit.until = this.now() + 30000;
        this.#circuits.set(circuitKey, circuit);
        if (error.retryAfterMs) this.quota.cooldown(policy.organizationRef, error.retryAfterMs);
      }
      throw error;
    } finally { release(); }
  }
}

export async function retryPause(error, { signal, remainingMs, attempt }) {
  const delay = Math.max(error.retryAfterMs ?? 0, Math.min(2000, 100 * 2 ** attempt + Math.floor(Math.random() * 100)));
  if (delay >= remainingMs) throw error;
  await sleep(delay, undefined, { signal });
}
