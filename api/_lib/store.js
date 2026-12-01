/**
 * Armazenamento de transações e controle de idempotência de webhooks.
 *
 * Usa Vercel KV / Upstash Redis REST API quando configurado no ambiente;
 * caso contrário, utiliza Map em memória no escopo da instância.
 */

const TTL_SECONDS = 60 * 60 * 24 * 30; // 30 dias
const TERMINAL_STATUSES = new Set(['approved', 'refunded']);

const memoryStore =
  globalThis.__familySearchElevyPayStore || (globalThis.__familySearchElevyPayStore = new Map());

function getKvConfig() {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  return url && token ? { url, token } : null;
}

function txKey(transactionId) {
  return `elevypay:tx:${String(transactionId).trim()}`;
}

async function kvCommand(args) {
  const kv = getKvConfig();
  if (!kv) return null;

  const response = await fetch(kv.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${kv.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });

  if (!response.ok) {
    throw new Error(`Erro ao acessar KV/Redis (HTTP ${response.status}).`);
  }
  const data = await response.json();
  return data.result ?? null;
}

export async function getTransaction(transactionId) {
  const key = txKey(transactionId);
  if (getKvConfig()) {
    const raw = await kvCommand(['GET', key]);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return memoryStore.get(key) || null;
}

export async function saveTransaction(record) {
  const key = txKey(record.transaction_id);
  const serialized = JSON.stringify(record);

  if (getKvConfig()) {
    await kvCommand(['SET', key, serialized, 'EX', String(TTL_SECONDS)]);
  } else {
    memoryStore.set(key, record);
  }
  return record;
}

/**
 * Atualiza a transação a partir de consulta de status (sem regredir status terminal).
 */
export async function syncTransactionStatus(transactionId, status) {
  const id = String(transactionId).trim();
  const existing = (await getTransaction(id)) || {
    transaction_id: transactionId,
    created_at: new Date().toISOString(),
    processed_events: [],
  };

  if (existing.status === status) {
    return existing;
  }

  // Evita regredir um pagamento já aprovado/estornado para pending.
  if (TERMINAL_STATUSES.has(existing.status) && status === 'pending') {
    return existing;
  }

  const updated = {
    ...existing,
    status,
    updated_at: new Date().toISOString(),
  };

  return saveTransaction(updated);
}

/**
 * Processa um evento de webhook de forma idempotente pelo transaction_id.
 */
export async function recordWebhookEvent({ transactionId, event, status, amount, paymentMethod, customer, paidAt }) {
  const id = String(transactionId).trim();
  const eventKey = `${event || 'unknown'}:${status || 'unknown'}:${paidAt || ''}`;
  const existing = await getTransaction(id);

  const processedEvents = Array.isArray(existing?.processed_events)
    ? existing.processed_events
    : [];

  // Idempotência: mesmo evento/status já processado ou status já idêntico.
  if (
    existing &&
    (processedEvents.includes(eventKey) ||
      (existing.status === status && existing.last_event === event))
  ) {
    return { alreadyProcessed: true, record: existing };
  }

  // Não permite regressão para pending se já houve aprovação/estorno.
  const nextStatus =
    existing && TERMINAL_STATUSES.has(existing.status) && status === 'pending'
      ? existing.status
      : status || existing?.status || 'pending';

  const now = new Date().toISOString();
  const updated = {
    ...(existing || {}),
    transaction_id: transactionId,
    status: nextStatus,
    amount: amount ?? existing?.amount ?? null,
    payment_method: paymentMethod || existing?.payment_method || 'pix',
    customer: customer || existing?.customer || null,
    paid_at: paidAt || existing?.paid_at || null,
    last_event: event || existing?.last_event || null,
    processed_events: [...processedEvents, eventKey],
    created_at: existing?.created_at || now,
    updated_at: now,
  };

  await saveTransaction(updated);
  return { alreadyProcessed: false, record: updated };
}
