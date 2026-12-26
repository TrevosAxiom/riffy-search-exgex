import { createHash } from 'node:crypto';

function amount(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw Error('Invalid budget amount');
  return value;
}

export function reservationRequest({ id, scopes, tokens, costMicrousd, attribution = {} }) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id) ||
      !Array.isArray(scopes) || !scopes.length || scopes.length > 12) throw Error('Invalid reservation');
  const normalized = scopes.map(s => {
    if (typeof s.key !== 'string' || !s.key || s.key.length > 256 ||
        typeof s.periodStart !== 'string' || !Number.isFinite(Date.parse(s.periodStart))) {
      throw Error('Invalid budget scope');
    }
    return { key: s.key, periodStart: new Date(s.periodStart).toISOString() };
  }).sort((a, b) => Buffer.compare(Buffer.from(a.key), Buffer.from(b.key)) || a.periodStart.localeCompare(b.periodStart));
  if (new Set(normalized.map(s => JSON.stringify(s))).size !== normalized.length) throw Error('Duplicate scope');
  const fields = ['tenantId', 'userId', 'agentId', 'agentVersion', 'model', 'priceVersion', 'accountRef'];
  if (!attribution || Array.isArray(attribution) || typeof attribution !== 'object' ||
      Object.keys(attribution).some(k => !fields.includes(k)) ||
      Object.values(attribution).some(v => typeof v !== 'string' || !v || v.length > 128)) {
    throw Error('Invalid usage attribution');
  }
  const stableAttribution = Object.fromEntries(Object.entries(attribution).sort(([a], [b]) => a.localeCompare(b)));
  const payload = { scopes: normalized, tokens: amount(tokens), costMicrousd: amount(costMicrousd), attribution: stableAttribution };
  return { id, ...payload, hash: createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
}

// The pool is supplied by a trusted service, never by model input.
export class PostgresBudgetLedger {
  constructor(pool) { this.pool = pool; }

  async transaction(operation) {
    for (let attempt = 0; ; attempt++) {
      const client = await this.pool.connect();
      let broken = false;
      try {
        await client.query('BEGIN');
        const result = await operation(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch { broken = true; }
        if (attempt >= 2 || !['40P01', '40001'].includes(error.code) || broken) throw error;
      } finally { client.release(broken); }
    }
  }

  async reserve(input) {
    const request = reservationRequest(input);
    return this.transaction(async c => {
      const inserted = await c.query(`INSERT INTO agent_os.budget_reservations
        (id, request_hash, reserved_tokens, reserved_cost_microusd,attribution)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING RETURNING id`,
      [request.id, request.hash, request.tokens, request.costMicrousd,JSON.stringify(request.attribution)]);
      if (!inserted.rowCount) {
        const existing = await c.query('SELECT request_hash, state FROM agent_os.budget_reservations WHERE id=$1', [request.id]);
        if (existing.rows[0]?.request_hash !== request.hash) throw Error('Reservation ID conflict');
        // An idempotent retry is not permission to dispatch inference again.
        return { id: request.id, dispatchAllowed: false, state: existing.rows[0].state };
      }
      for (const scope of request.scopes) {
        const updated = await c.query(`UPDATE agent_os.budget_accounts
          SET tokens_committed=tokens_committed+$3,
              cost_committed_microusd=cost_committed_microusd+$4
          WHERE scope_key=$1 AND period_start=$2 AND clock_timestamp() >= period_start AND clock_timestamp() < period_end
            AND tokens_committed+$3 <= token_limit
            AND cost_committed_microusd+$4 <= cost_limit_microusd RETURNING scope_key`,
        [scope.key, scope.periodStart, request.tokens, request.costMicrousd]);
        if (!updated.rowCount) throw Error('Budget unavailable or exhausted');
        await c.query(`INSERT INTO agent_os.budget_reservation_scopes
          (reservation_id,scope_key,period_start) VALUES ($1,$2,$3)`,
        [request.id, scope.key, scope.periodStart]);
      }
      return { id: request.id, dispatchAllowed: true, state: 'reserved' };
    });
  }

  async markUnknown(id) {
    await this.pool.query(`UPDATE agent_os.budget_reservations SET state='unknown'
      WHERE id=$1 AND state='reserved'`, [id]);
  }

  async settle(id, { tokens, costMicrousd }) {
    amount(tokens); amount(costMicrousd);
    return this.transaction(async c => {
      const found = await c.query('SELECT * FROM agent_os.budget_reservations WHERE id=$1 FOR UPDATE', [id]);
      const r = found.rows[0];
      if (!r) throw Error('Unknown reservation');
      if (r.state === 'settled') {
        if (BigInt(r.actual_tokens) !== BigInt(tokens) || BigInt(r.actual_cost_microusd) !== BigInt(costMicrousd)) {
          throw Error('Settlement conflict');
        }
        return { settled: true, duplicate: true };
      }
      // Use the same bytewise scope order as reservations to avoid overlapping-scope deadlocks.
      await c.query(`SELECT a.scope_key FROM agent_os.budget_accounts a
        JOIN agent_os.budget_reservation_scopes s USING (scope_key,period_start)
        WHERE s.reservation_id=$1 ORDER BY a.scope_key COLLATE "C",a.period_start FOR UPDATE OF a`, [id]);
      // Record overages even if limits are exceeded; subsequent reservations fail closed.
      await c.query(`UPDATE agent_os.budget_accounts a
        SET tokens_committed=a.tokens_committed+$2::bigint-$3::bigint,
            cost_committed_microusd=a.cost_committed_microusd+$4::bigint-$5::bigint
        FROM agent_os.budget_reservation_scopes s
        WHERE s.reservation_id=$1 AND a.scope_key=s.scope_key AND a.period_start=s.period_start`,
      [id, tokens, r.reserved_tokens, costMicrousd, r.reserved_cost_microusd]);
      await c.query(`UPDATE agent_os.budget_reservations SET state='settled',actual_tokens=$2,
        actual_cost_microusd=$3,settled_at=now() WHERE id=$1`, [id, tokens, costMicrousd]);
      return { settled: true, duplicate: false };
    });
  }
}
