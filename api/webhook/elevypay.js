import { checkTransactionStatus } from '../_lib/elevypay.js';
import { methodNotAllowed, readJsonBody, sendJson } from '../_lib/http.js';
import { recordWebhookEvent } from '../_lib/store.js';
import { normalizeStatus } from '../_lib/validation.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return methodNotAllowed(res, ['POST']);
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { success: false, error: err.message });
  }

  const transactionId = body?.transaction_id;
  if (transactionId === undefined || transactionId === null || String(transactionId).trim() === '') {
    return sendJson(res, 400, { success: false, error: 'Campo transaction_id é obrigatório.' });
  }

  let resolvedStatus = normalizeStatus(body.status);
  if (!resolvedStatus && typeof body.event === 'string' && body.event.startsWith('transaction.')) {
    resolvedStatus = normalizeStatus(body.event.slice('transaction.'.length));
  }

  // Verificação opcional contra a API da ElevyPay para maior segurança contra webhooks falsificados.
  if (process.env.ELEVYPAY_VERIFY_WEBHOOK === 'true') {
    try {
      const checked = await checkTransactionStatus(transactionId);
      const checkedStatus = normalizeStatus(checked.status);
      if (checkedStatus) {
        resolvedStatus = checkedStatus;
      }
    } catch (err) {
      console.warn('[ElevyPay][webhook] Falha ao revalidar status via API:', err?.message);
    }
  }

  try {
    const result = await recordWebhookEvent({
      transactionId,
      event: body.event ? String(body.event) : null,
      status: resolvedStatus || 'pending',
      amount: typeof body.amount === 'number' ? body.amount : null,
      paymentMethod: body.payment_method ? String(body.payment_method) : 'pix',
      customer: body.customer && typeof body.customer === 'object' ? body.customer : null,
      paidAt: body.paid_at ? String(body.paid_at) : null,
    });

    if (!result.alreadyProcessed && result.record.status === 'approved') {
      console.info(
        `[ElevyPay][webhook] Pagamento aprovado para transação ${result.record.transaction_id}.`
      );
    }

    return sendJson(res, 200, {
      success: true,
      received: true,
      idempotent: result.alreadyProcessed,
      transaction_id: result.record.transaction_id,
      status: result.record.status,
    });
  } catch (err) {
    console.error('[ElevyPay][webhook] Erro ao processar postback:', err?.message);
    return sendJson(res, 500, { success: false, error: 'Erro interno ao processar webhook.' });
  }
}
