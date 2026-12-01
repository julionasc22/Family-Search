import crypto from 'node:crypto';
import { createPixTransaction, ElevyPayError } from '../_lib/elevypay.js';
import { methodNotAllowed, readJsonBody, resolvePostbackUrl, sendJson } from '../_lib/http.js';
import { saveTransaction } from '../_lib/store.js';
import {
  PRODUCT_AMOUNT_CENTS,
  PRODUCT_DESCRIPTION_PREFIX,
  validateCustomerPayload,
} from '../_lib/validation.js';

function generateOrderNumber() {
  const randomSuffix = crypto.randomInt(1000, 9999);
  const timePart = String(Date.now()).slice(-6);
  return `${timePart}${randomSuffix}`;
}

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

  const validation = validateCustomerPayload(body.customer);
  if (!validation.valid) {
    return sendJson(res, 400, { success: false, error: validation.error });
  }

  const orderId = generateOrderNumber();
  const description = `${PRODUCT_DESCRIPTION_PREFIX} - Pedido #${orderId}`;

  let postbackUrl;
  try {
    postbackUrl = resolvePostbackUrl(req);
  } catch (err) {
    return sendJson(res, 500, { success: false, error: err.message });
  }

  try {
    const transaction = await createPixTransaction({
      amount: PRODUCT_AMOUNT_CENTS,
      description,
      postbackUrl,
      customer: validation.customer,
    });

    await saveTransaction({
      transaction_id: transaction.transaction_id,
      order_id: orderId,
      status: transaction.status,
      amount: PRODUCT_AMOUNT_CENTS,
      payment_method: 'pix',
      description,
      customer: {
        name: validation.customer.name,
        email: validation.customer.email,
        document: validation.customer.document,
        phone: validation.customer.phone,
      },
      family: body.family && typeof body.family === 'object' ? body.family : null,
      processed_events: [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    return sendJson(res, 200, {
      success: true,
      order_id: orderId,
      transaction_id: transaction.transaction_id,
      status: transaction.status,
      amount: PRODUCT_AMOUNT_CENTS,
      pix_code: transaction.pix_code,
      pix_qr_code: transaction.pix_qr_code,
    });
  } catch (err) {
    const statusCode = err instanceof ElevyPayError ? err.statusCode : 500;
    const message = err?.message || 'Não foi possível gerar a cobrança Pix.';
    console.error('[ElevyPay][create]', message);
    return sendJson(res, statusCode, { success: false, error: message });
  }
}
