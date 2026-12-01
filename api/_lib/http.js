/**
 * Helpers HTTP compartilhados para as Serverless Functions da Vercel.
 */

export function sendJson(res, statusCode, payload, extraHeaders = {}) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [key, value] of Object.entries(extraHeaders)) {
    res.setHeader(key, value);
  }
  res.end(JSON.stringify(payload));
}

export function methodNotAllowed(res, allowedMethods) {
  const allow = Array.isArray(allowedMethods) ? allowedMethods.join(', ') : String(allowedMethods);
  return sendJson(
    res,
    405,
    { success: false, error: `Método não permitido. Use: ${allow}.` },
    { Allow: allow }
  );
}

/**
 * Lê e faz o parse do corpo JSON de forma segura, compatível com body já parseado
 * pela Vercel ou stream bruto em ambientes locais.
 */
export async function readJsonBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      return req.body;
    }
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body);
    return parseJsonText(raw);
  }

  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return parseJsonText(raw);
}

function parseJsonText(raw) {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    const err = new Error('JSON inválido no corpo da requisição.');
    err.statusCode = 400;
    throw err;
  }
}

/**
 * Resolve a URL pública de postback para a ElevyPay.
 */
export function resolvePostbackUrl(req) {
  const explicit = (process.env.ELEVYPAY_POSTBACK_URL || '').trim();
  if (explicit) return explicit;

  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (appUrl) return `${appUrl}/webhook/elevypay`;

  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = (Array.isArray(protoHeader) ? protoHeader[0] : protoHeader || 'https')
    .split(',')[0]
    .trim();

  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
  const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader || '').split(',')[0].trim();

  if (!host) {
    throw new Error('Não foi possível determinar o domínio para postback_url. Configure ELEVYPAY_POSTBACK_URL.');
  }

  return `${proto}://${host}/webhook/elevypay`;
}
