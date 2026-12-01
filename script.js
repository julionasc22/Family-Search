const form = document.querySelector('#search-form');
const dialog = document.querySelector('#result-dialog');
const loading = document.querySelector('#loading');
const result = document.querySelector('#result');
const treePreview = document.querySelector('.preview-tree');
treePreview.removeAttribute('role');
treePreview.removeAttribute('aria-label');
treePreview.replaceChildren(document.querySelector('#tree-template').content.cloneNode(true));
dialog.append(document.querySelector('#contact-template').content.cloneNode(true));
const contactStep = document.querySelector('#contact-step');
const contactForm = document.querySelector('#contact-form');
const paymentStep = document.querySelector('#payment-step');
const familyStep = document.querySelector('#family-step');
const familyForm = document.querySelector('#family-form');
const contactMessage = document.querySelector('#contact-message');
const contactSubmit = document.querySelector('#contact-submit');
const documentInput = document.querySelector('#contact-document');
const phoneInput = document.querySelector('#contact-phone');

const pixLoading = document.querySelector('#pix-loading');
const pixError = document.querySelector('#pix-error');
const pixErrorText = document.querySelector('#pix-error-text');
const pixRetryButton = document.querySelector('#pix-retry-button');
const pixActive = document.querySelector('#pix-active');
const pixStatusLabel = document.querySelector('#pix-status-label');
const pixQrWrap = document.querySelector('#pix-qr-wrap');
const pixQrImage = document.querySelector('#pix-qr-image');
const pixCodeInput = document.querySelector('#pix-code-input');
const pixCopyButton = document.querySelector('#pix-copy-button');
const pixCopyFeedback = document.querySelector('#pix-copy-feedback');
const pixTransactionMeta = document.querySelector('#pix-transaction-meta');
const pixCheckButton = document.querySelector('#pix-check-button');
const pixApproved = document.querySelector('#pix-approved');
const approvedEmail = document.querySelector('#approved-email');
const pixViewTreeButton = document.querySelector('#pix-view-tree-button');
const pixFailed = document.querySelector('#pix-failed');
const pixFailedTitle = document.querySelector('#pix-failed-title');
const pixFailedText = document.querySelector('#pix-failed-text');
const pixNewButton = document.querySelector('#pix-new-button');
const priceButton = document.querySelector('#price-button');
const priceNote = document.querySelector('#price-note');

const POLL_INTERVAL_MS = 4000;
const MAX_POLL_ATTEMPTS = 225; // ~15 minutos

let timer;
let pollTimer;
let pollAttempts = 0;
let activeTransactionId = null;
let lastCustomerPayload = null;
let createAbortController = null;

function onlyDigits(value) {
  return String(value || '').replace(/\D+/g, '');
}

function formatCpf(value) {
  const digits = onlyDigits(value).slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

function isValidCpf(value) {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const calcDigit = (base, weightStart) => {
    let sum = 0;
    for (let i = 0; i < base.length; i += 1) {
      sum += Number(base[i]) * (weightStart - i);
    }
    const mod = (sum * 10) % 11;
    return mod === 10 ? 0 : mod;
  };
  return calcDigit(cpf.slice(0, 9), 10) === Number(cpf[9]) &&
    calcDigit(cpf.slice(0, 10), 11) === Number(cpf[10]);
}

function formatPhone(value) {
  const digits = onlyDigits(value).slice(0, 11);
  if (digits.length <= 2) return digits.length ? `(${digits}` : '';
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  pollAttempts = 0;
}

function abortActiveCreate() {
  if (createAbortController) {
    createAbortController.abort();
    createAbortController = null;
  }
}

function setPaymentView(view) {
  pixLoading.hidden = view !== 'loading';
  pixError.hidden = view !== 'error';
  pixActive.hidden = view !== 'active';
  pixApproved.hidden = view !== 'approved';
  pixFailed.hidden = view !== 'failed';
}

function collectFamilyData() {
  const values = new FormData(familyForm);
  const family = {};
  for (const [key, value] of values.entries()) {
    const trimmed = String(value || '').trim();
    if (trimmed) family[key] = trimmed;
  }
  return family;
}

function renderPixQrCode(qrValue) {
  if (!qrValue) {
    pixQrWrap.hidden = true;
    pixQrImage.removeAttribute('src');
    return;
  }
  const normalized = qrValue.startsWith('data:image/') || qrValue.startsWith('http')
    ? qrValue
    : `data:image/png;base64,${qrValue}`;
  pixQrImage.src = normalized;
  pixQrWrap.hidden = false;
}

function applyTransactionStatus(status) {
  if (status === 'approved') {
    stopPolling();
    approvedEmail.textContent = lastCustomerPayload?.email || contactForm.elements.email.value.trim();
    setPaymentView('approved');
    return true;
  }

  if (status === 'refunded' || status === 'failed') {
    stopPolling();
    pixFailedTitle.textContent = status === 'refunded' ? 'Pagamento estornado' : 'Pagamento não concluído';
    pixFailedText.textContent =
      status === 'refunded'
        ? 'Esta transação foi estornada. Você pode gerar uma nova cobrança Pix.'
        : 'O pagamento não foi aprovado ou expirou. Gere um novo código Pix para tentar novamente.';
    setPaymentView('failed');
    return true;
  }

  pixStatusLabel.textContent = 'Aguardando confirmação do pagamento...';
  return false;
}

async function checkPixStatus(transactionId, { manual = false } = {}) {
  if (!transactionId) return;
  if (manual) {
    pixCheckButton.disabled = true;
    pixCheckButton.textContent = 'Verificando...';
  }

  try {
    const response = await fetch(`/api/pix/status?id=${encodeURIComponent(transactionId)}`, {
      cache: 'no-store',
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.success && data.status) {
      const finished = applyTransactionStatus(data.status);
      if (!finished && manual) {
        pixStatusLabel.textContent = 'Pagamento ainda pendente. Aguarde alguns segundos após pagar.';
      }
    }
  } catch {
    if (manual) {
      pixStatusLabel.textContent = 'Não foi possível verificar agora. Tentando novamente em instantes.';
    }
  } finally {
    if (manual) {
      pixCheckButton.disabled = false;
      pixCheckButton.textContent = 'Já paguei, verificar';
    }
  }
}

function startPolling(transactionId) {
  stopPolling();
  activeTransactionId = transactionId;
  pollTimer = setInterval(() => {
    pollAttempts += 1;
    if (pollAttempts > MAX_POLL_ATTEMPTS) {
      stopPolling();
      pixStatusLabel.textContent = 'Verificação automática pausada. Clique em "Já paguei, verificar".';
      return;
    }
    checkPixStatus(transactionId);
  }, POLL_INTERVAL_MS);
}

async function createPixCharge(customer) {
  stopPolling();
  abortActiveCreate();
  activeTransactionId = null;
  lastCustomerPayload = customer;
  pixCopyFeedback.hidden = true;
  setPaymentView('loading');

  createAbortController = new AbortController();
  contactSubmit.disabled = true;

  try {
    const response = await fetch('/api/pix/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer,
        family: collectFamilyData(),
      }),
      signal: createAbortController.signal,
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) {
      throw new Error(data.error || 'Erro ao gerar a cobrança Pix.');
    }

    pixCodeInput.value = data.pix_code || '';
    renderPixQrCode(data.pix_qr_code);
    pixTransactionMeta.textContent = `Pedido #${data.order_id || data.transaction_id} · Transação ${data.transaction_id}`;
    setPaymentView('active');

    if (!applyTransactionStatus(data.status)) {
      startPolling(data.transaction_id);
    }
  } catch (err) {
    if (err?.name === 'AbortError') return;
    pixErrorText.textContent = err?.message || 'Não foi possível comunicar com o servidor de pagamentos.';
    setPaymentView('error');
  } finally {
    contactSubmit.disabled = false;
    createAbortController = null;
  }
}

documentInput.addEventListener('input', () => {
  documentInput.value = formatCpf(documentInput.value);
  documentInput.setCustomValidity('');
});

phoneInput.addEventListener('input', () => {
  phoneInput.value = formatPhone(phoneInput.value);
  phoneInput.setCustomValidity('');
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  const data = new FormData(form);
  document.querySelector('#preview-name').textContent = `${data.get('firstName').trim()} ${data.get('lastName').trim()}`;
  loading.hidden = true; result.hidden = true; contactStep.hidden = true; paymentStep.hidden = true; familyStep.hidden = false;
  contactForm.reset();
  familyForm.reset();
  documentInput.setCustomValidity('');
  phoneInput.setCustomValidity('');
  priceButton.hidden = false;
  priceNote.textContent = 'O acesso à árvore completa custa R$ 37,90.';
  priceNote.classList.remove('highlight');
  contactMessage.hidden = true;
  stopPolling();
  abortActiveCreate();
  dialog.showModal();
  clearTimeout(timer);
  familyForm.elements.birthDate.focus();
});

familyForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!familyForm.reportValidity()) return;
  const values = new FormData(familyForm);
  ['father', 'mother', 'paternalGrandfather', 'paternalGrandmother', 'maternalGrandfather', 'maternalGrandmother'].forEach((key) => {
    const cardName = document.querySelector(`[data-family="${key}"]`);
    cardName.textContent = values.get(key).trim() || (key.endsWith('Grandmother') ? 'Não informada' : 'Não informado');
  });
  familyStep.hidden = true;
  loading.hidden = false;
  dialog.scrollTop = 0;
  // Protótipo: substituir o temporizador pela resposta confirmada da integração.
  timer = setTimeout(() => { loading.hidden = true; result.hidden = false; }, 1100);
});

document.querySelector('.close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
dialog.addEventListener('close', () => {
  clearTimeout(timer);
  stopPolling();
  abortActiveCreate();
});

document.querySelector('#price-button').addEventListener('click', () => {
  result.hidden = true;
  contactStep.hidden = false;
  contactForm.elements.name.value = document.querySelector('#preview-name').textContent;
  dialog.scrollTop = 0;
  document.querySelector('#contact-email').focus();
});

document.querySelector('#contact-back').addEventListener('click', () => {
  contactStep.hidden = true;
  result.hidden = false;
  document.querySelector('#price-button').focus();
});

contactForm.addEventListener('submit', (event) => {
  event.preventDefault();
  contactMessage.hidden = true;

  const cpfDigits = onlyDigits(documentInput.value);
  if (!isValidCpf(cpfDigits)) {
    documentInput.setCustomValidity('Informe um CPF válido com 11 dígitos.');
  } else {
    documentInput.setCustomValidity('');
  }

  const phoneDigits = onlyDigits(phoneInput.value);
  if (phoneDigits.length < 10 || phoneDigits.length > 11) {
    phoneInput.setCustomValidity('Informe um celular válido com DDD.');
  } else {
    phoneInput.setCustomValidity('');
  }

  if (!contactForm.reportValidity()) return;

  const customer = {
    name: contactForm.elements.name.value.trim(),
    email: contactForm.elements.email.value.trim(),
    document: cpfDigits,
    phone: phoneDigits,
  };

  document.querySelector('#delivery-email').textContent = customer.email;
  contactStep.hidden = true;
  paymentStep.hidden = false;
  dialog.scrollTop = 0;
  document.querySelector('#payment-back').focus();

  createPixCharge(customer);
});

document.querySelector('#payment-back').addEventListener('click', () => {
  stopPolling();
  abortActiveCreate();
  paymentStep.hidden = true;
  contactStep.hidden = false;
  document.querySelector('#contact-email').focus();
});

pixRetryButton.addEventListener('click', () => {
  if (lastCustomerPayload) createPixCharge(lastCustomerPayload);
});

pixNewButton.addEventListener('click', () => {
  if (lastCustomerPayload) createPixCharge(lastCustomerPayload);
});

pixCheckButton.addEventListener('click', () => {
  checkPixStatus(activeTransactionId, { manual: true });
});

pixCopyButton.addEventListener('click', async () => {
  const code = pixCodeInput.value.trim();
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
  } catch {
    pixCodeInput.select();
    document.execCommand('copy');
  }
  pixCopyFeedback.textContent = 'Código Pix copiado para a área de transferência!';
  pixCopyFeedback.hidden = false;
  pixCopyButton.textContent = 'Copiado!';
  setTimeout(() => {
    pixCopyButton.textContent = 'Copiar código';
  }, 2200);
});

pixViewTreeButton.addEventListener('click', () => {
  paymentStep.hidden = true;
  priceButton.hidden = true;
  priceNote.textContent = 'Pagamento confirmado! Sua árvore completa foi liberada.';
  priceNote.classList.add('highlight');
  result.hidden = false;
  dialog.scrollTop = 0;
});

document.querySelector('#back-to-search').addEventListener('click', () => setTimeout(() => form.elements.firstName.focus(), 400));
