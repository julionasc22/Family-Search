import { checkTransactionStatus, ElevyPayError } from '../_lib/elevypay.js';
import { methodNotAllowed, sendJson } from '../_lib/http.js';
import { getTransaction, syncTransactionStatus } from '../_lib/store.js';
import { normalizeStatus } from '../_lib/validation.js';

function extractTransactionId(req) {
  if (req.query && (req.query.id || req.query.transaction_id)) {
    return String(req.query.id || req.query.transaction_id).trim();
  }
  const url = new URL(req.url || '/', 'http://localhost');
  return (url.searchParams.get('id') || url.searchParams.get('transaction_id') || '').trim();
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return methodNotAllowed(res, ['GET']);
  }

  const transactionId = extractTransactionId(req);
  if (!transactionId || !/^[a-zA-Z0-9_-]{1,64}$/.test(transactionId)) {
    return sendJson(res, 400, { success: false, error: 'Parâmetro id inválido ou ausente.' });
  }

  try {
    const remote = await checkTransactionStatus(transactionId);
    const normalized = normalizeStatus(remote.status) || 'pending';
    const synced = await syncTransactionStatus(remote.transaction_id, normalized);

    return sendJson(res, 200, {
      success: true,
      transaction_id: remote.transaction_id,
      status: synced.status,
    });
  } catch (err) {
    // Caso o webhook já tenha confirmado localmente e ocorra indisponibilidade momentânea, preserva o estado conhecido.
    const cached = await getTransaction(transactionId);
    if (cached?.status && cached.status !== 'pending') {
      return sendJson(res, 200, {
        success: true,
        transaction_id: cached.transaction_id,
        status: cached.status,
      });
    }

    const statusCode = err instanceof ElevyPayError ? err.statusCode : 500;
    const message = err?.message || 'Erro ao consultar status da transação.';
    console.error('[ElevyPay][status]', message);
    return sendJson(res, statusCode, { success: false, error: message });
  }
}
