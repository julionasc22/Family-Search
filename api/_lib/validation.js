/**
 * Validações e sanitização de dados de entrada do checkout e webhook.
 */

export const PRODUCT_AMOUNT_CENTS = 3790; // R$ 37,90 em centavos
export const PRODUCT_DESCRIPTION_PREFIX = 'Árvore genealógica completa';

export const ALLOWED_STATUSES = new Set(['pending', 'approved', 'refunded', 'failed']);

export function onlyDigits(value) {
  return String(value ?? '').replace(/\D+/g, '');
}

/**
 * Valida CPF brasileiro (11 dígitos e dígitos verificadores).
 */
export function isValidCpf(value) {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(cpf)) return false;

  const calcDigit = (base, weightStart) => {
    let sum = 0;
    for (let i = 0; i < base.length; i += 1) {
      sum += Number(base[i]) * (weightStart - i);
    }
    const mod = (sum * 10) % 11;
    return mod === 10 ? 0 : mod;
  };

  const d1 = calcDigit(cpf.slice(0, 9), 10);
  const d2 = calcDigit(cpf.slice(0, 10), 11);
  return d1 === Number(cpf[9]) && d2 === Number(cpf[10]);
}

export function isValidEmail(value) {
  const email = String(value ?? '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

/**
 * Valida e normaliza os dados do cliente exigidos pela ElevyPay.
 */
export function validateCustomerPayload(rawCustomer) {
  if (!rawCustomer || typeof rawCustomer !== 'object') {
    return { valid: false, error: 'Dados do cliente são obrigatórios.' };
  }

  const name = String(rawCustomer.name ?? '').trim().replace(/\s+/g, ' ');
  const email = String(rawCustomer.email ?? '').trim().toLowerCase();
  const document = onlyDigits(rawCustomer.document);
  const phone = onlyDigits(rawCustomer.phone);

  if (name.length < 3) {
    return { valid: false, error: 'Informe seu nome completo.' };
  }
  if (!isValidEmail(email)) {
    return { valid: false, error: 'Informe um e-mail válido.' };
  }
  if (!isValidCpf(document)) {
    return { valid: false, error: 'Informe um CPF válido.' };
  }
  if (phone.length < 10 || phone.length > 11) {
    return { valid: false, error: 'Informe um celular válido com DDD.' };
  }

  return {
    valid: true,
    customer: { name, email, document, phone },
  };
}

export function normalizeStatus(status) {
  const normalized = String(status ?? '').trim().toLowerCase();
  return ALLOWED_STATUSES.has(normalized) ? normalized : null;
}
