import { validateRegistry } from './agents.mjs';
import { PostgresBudgetLedger } from './budget-ledger.mjs';

// Basic Stage 1 controls; persist via an operator-owned adapter, not a browser-provided store.
export class AgentAdmin {
  constructor({ store }) { this.store = store; }
  #authorize(actor) {
    if (!actor?.userId || !actor.permissions?.includes('agents.manage')) throw Error('Forbidden');
  }
  async list(actor) {
    this.#authorize(actor);
    const snapshot = await this.store.read();
    return { revision: snapshot.revision, agents: structuredClone(snapshot.agents) };
  }
  async update(actor, { id, expectedRevision, patch }) {
    this.#authorize(actor);
    const snapshot = await this.store.read();
    if (snapshot.revision !== expectedRevision) throw Error('Configuration changed');
    const existing = snapshot.agents.find(a => a.id === id);
    if (!existing) throw Error('Unknown agent');
    if (!patch || Object.keys(patch).some(k => ['id', 'version', 'schemaVersion', 'accountRef', 'secretRef'].includes(k))) {
      throw Error('Identity and credential changes require operator provisioning');
    }
    const next = { ...existing, ...structuredClone(patch), version: existing.version + 1 };
    const registry = snapshot.agents.map(a => a.id === id ? next : a);
    validateRegistry(registry);
    if (next.enabled && !next.models?.length) throw Error('Configure approved models before activation');
    return this.store.compareAndSwap(expectedRevision, { agents: registry,
      audit: { actorId: actor.userId, action: 'agent.config.updated', agentId: id, version: next.version } });
  }
  async register(actor, { configuration, expectedRevision }) {
    this.#authorize(actor);
    if (!actor.permissions.includes('agents.provision') || configuration?.enabled !== false) {
      throw Error('Only operators can register paused identities');
    }
    const snapshot = await this.store.read();
    if (snapshot.revision !== expectedRevision) throw Error('Configuration changed');
    const registry = [...snapshot.agents, structuredClone(configuration)];
    validateRegistry(registry);
    return this.store.compareAndSwap(expectedRevision, { agents: registry,
      audit: { actorId: actor.userId, action: 'agent.registered', agentId: configuration.id, version: configuration.version } });
  }
  async rollback(actor, { id, version, expectedRevision }) {
    this.#authorize(actor);
    const history = await this.store.history();
    const previous = history.flatMap(h => h.agents).find(a => a.id === id && a.version === version);
    if (!previous) throw Error('Unknown historical configuration');
    const { id: ignoredId, version: ignoredVersion, schemaVersion, accountRef, secretRef, ...patch } = previous;
    // Restored configurations are always paused and get a new immutable version.
    return this.update(actor, { id, expectedRevision, patch: { ...patch, enabled: false } });
  }
}

export class PostgresConfigStore {
  constructor(pool) { this.pool = pool; this.transactions = new PostgresBudgetLedger(pool); }
  async initialize(registry) {
    validateRegistry(registry);
    await this.pool.query(`INSERT INTO agent_os.configuration (id,revision,registry)
      VALUES (1,0,$1) ON CONFLICT (id) DO NOTHING`, [JSON.stringify(registry)]);
  }
  async read() {
    const row = (await this.pool.query('SELECT revision,registry FROM agent_os.configuration WHERE id=1')).rows[0];
    if (!row) throw Error('Configuration not initialized');
    validateRegistry(row.registry);
    const revision = Number(row.revision);
    if (!Number.isSafeInteger(revision)) throw Error('Invalid configuration revision');
    return { revision, agents: row.registry };
  }
  async compareAndSwap(expected, { agents, audit }) {
    validateRegistry(agents);
    return this.transactions.transaction(async c => {
      const row = (await c.query('SELECT revision,registry FROM agent_os.configuration WHERE id=1 FOR UPDATE')).rows[0];
      if (!row || Number(row.revision) !== expected) throw Error('Configuration changed');
      await c.query('INSERT INTO agent_os.configuration_history (revision,registry,audit) VALUES ($1,$2,$3)',
        [expected, JSON.stringify(row.registry), JSON.stringify(audit)]);
      await c.query('UPDATE agent_os.configuration SET revision=revision+1,registry=$1 WHERE id=1', [JSON.stringify(agents)]);
      return { revision: expected + 1 };
    });
  }
  async history() {
    return (await this.pool.query('SELECT revision,registry,audit FROM agent_os.configuration_history ORDER BY revision')).rows
      .map(r => ({ revision: Number(r.revision), agents: r.registry, audit: r.audit }));
  }
}

export class MemoryConfigStore {
  #revision = 0; #agents; #history = [];
  constructor(registry) { validateRegistry(registry); this.#agents = structuredClone(registry); }
  async read() { return { revision: this.#revision, agents: structuredClone(this.#agents) }; }
  async compareAndSwap(expected, { agents, audit }) {
    if (expected !== this.#revision) throw Error('Configuration changed');
    this.#history.push({ revision: this.#revision, agents: this.#agents, audit: structuredClone(audit) });
    this.#agents = structuredClone(agents); this.#revision++;
    return { revision: this.#revision };
  }
  history() { return structuredClone(this.#history); }
}
