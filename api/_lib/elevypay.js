/**
 * Cliente HTTP da API de Pagamentos ElevyPay (v1).
 *
 * Especificação:
 * - Base URL: https://app.elevypay.com
 * - Auth: Header X-API-Key
 * - Criar Pix: POST /api/v1/transaction.php
 * - Consultar status: GET /api/v1/check_status.php?id={transaction_id}
 */

const REQUEST_TIMEOUT_MS = 15000;

export class ElevyPayError extends Error {
  constructor(message, { statusCode = 502, details = null } = {}) {
    super(message);
    this.name = 'ElevyPayError';
    this.statusCode = statusCode;
    this.details = details;
  }
}

function getConfig() {
  const baseUrl = (process.env.ELEVYPAY_BASE_URL || 'https://app.elevypay.com').trim().replace(/\/+$/, '');
  const storeId = (process.env.ELEVYPAY_STORE_ID || '237').trim();
  const productHash = (process.env.ELEVYPAY_PRODUCT_HASH || 'prod_cfc04891f667f6ea').trim();
  const apiKey = (process.env.ELEVYPAY_API_KEY || '').trim();

  if (!apiKey) {
    throw new ElevyPayError('Credencial ELEVYPAY_API_KEY não configurada no servidor.', {
      statusCode: 500,
    });
  }

  return { baseUrl, storeId, productHash, apiKey };
}

async function requestElevyPay(path, { method = 'GET', body } = {}) {
  const { baseUrl, apiKey } = getConfig();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  const headers = {
    'X-API-Key': apiKey,
    Accept: 'application/json',
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new ElevyPayError('Tempo limite excedido ao comunicar com a ElevyPay.', { statusCode: 504 });
    }
    throw new ElevyPayError('Falha de conexão com o gateway de pagamento.', { statusCode: 502 });
  } finally {
    clearTimeout(timeout);
  }

  const rawText = await response.text();
  let data = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }

  if (!response.ok || !data || data.success === false) {
    const gatewayMessage =
      (data && (data.message || data.error)) ||
      `Erro na API ElevyPay (HTTP ${response.status}).`;
    throw new ElevyPayError(gatewayMessage, {
      statusCode: response.status >= 400 && response.status < 500 ? 400 : 502,
      details: data,
    });
  }

  return data;
}

/**
 * Cria uma transação Pix na ElevyPay.
 * @param {object} params
 * @param {number} params.amount Valor em centavos (ex: 3790 = R$ 37,90).
 * @param {string} params.description Descrição do pedido.
 * @param {string} params.postbackUrl URL pública para webhook.
 * @param {{ name: string, email: string, document: string, phone: string }} params.customer
 * @param {string} [params.productHash] Hash/ID do produto na ElevyPay.
 */
export async function createPixTransaction({ amount, description, postbackUrl, customer, productHash }) {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new ElevyPayError('Valor da transação deve ser um inteiro positivo em centavos.', {
      statusCode: 400,
    });
  }

  const resolvedProductHash = String(productHash ?? getConfig().productHash).trim();
  if (!resolvedProductHash) {
    throw new ElevyPayError('Identificador ELEVYPAY_PRODUCT_HASH não configurado no servidor.', {
      statusCode: 500,
    });
  }

  const payload = {
    amount,
    payment_method: 'pix',
    productHash: resolvedProductHash,
    description,
    postback_url: postbackUrl,
    customer: {
      name: customer.name,
      email: customer.email,
      document: customer.document,
      phone: customer.phone,
    },
  };

  const data = await requestElevyPay('/api/v1/transaction.php', {
    method: 'POST',
    body: payload,
  });

  if (!data.transaction_id || !data.pix_code) {
    throw new ElevyPayError('Resposta inesperada da ElevyPay ao gerar cobrança Pix.', {
      statusCode: 502,
      details: data,
    });
  }

  return {
    success: true,
    transaction_id: data.transaction_id,
    status: data.status || 'pending',
    pix_code: data.pix_code,
    pix_qr_code: data.pix_qr_code || '',
  };
}

/**
 * Consulta o status atual de uma transação na ElevyPay.
 * @param {string|number} transactionId
 */
export async function checkTransactionStatus(transactionId) {
  const id = String(transactionId ?? '').trim();
  if (!id) {
    throw new ElevyPayError('Parâmetro transaction_id é obrigatório.', { statusCode: 400 });
  }

  const data = await requestElevyPay(`/api/v1/check_status.php?id=${encodeURIComponent(id)}`, {
    method: 'GET',
  });

  return {
    success: true,
    transaction_id: data.transaction_id ?? transactionId,
    status: data.status || 'pending',
  };
}
