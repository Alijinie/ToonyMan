import { SUPPORTED_WEBHOOK_VERSION } from './config.js';
import { toBigIntUnits } from './ledger.js';

export function hexToBytes(hex) {
  const clean = String(hex ?? '').trim().toLowerCase();
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) {
    throw new Error('Invalid hex string');
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Verifies Alien Payments Webhook v3 Ed25519 signature over the raw UTF-8 body.
 * Header: X-Webhook-Signature (hex-encoded Ed25519 signature).
 */
export async function verifyWebhookSignature(publicKeyHex, signatureHex, rawBody) {
  if (!publicKeyHex || !signatureHex || typeof rawBody !== 'string') {
    return false;
  }
  try {
    const publicKey = await crypto.subtle.importKey(
      'raw',
      hexToBytes(publicKeyHex),
      { name: 'Ed25519' },
      false,
      ['verify'],
    );
    return await crypto.subtle.verify(
      'Ed25519',
      publicKey,
      hexToBytes(signatureHex),
      new TextEncoder().encode(rawBody),
    );
  } catch {
    return false;
  }
}

export async function handlePaymentWebhook(request, env, now = Date.now()) {
  const rawBody = await request.text();
  const signatureHex = request.headers.get('x-webhook-signature') ?? '';
  if (!signatureHex) {
    return { status: 401, body: { error: 'Missing X-Webhook-Signature header' } };
  }

  const version = request.headers.get('x-webhook-version');
  if (version !== null && version !== SUPPORTED_WEBHOOK_VERSION) {
    return {
      status: 400,
      body: { error: `Unsupported X-Webhook-Version: ${version}` },
    };
  }

  const publicKeyHex = String(env?.WEBHOOK_PUBLIC_KEY ?? '').trim();
  if (!publicKeyHex) {
    return { status: 500, body: { error: 'WEBHOOK_PUBLIC_KEY is not configured' } };
  }

  const valid = await verifyWebhookSignature(publicKeyHex, signatureHex, rawBody);
  if (!valid) {
    return { status: 401, body: { error: 'Invalid webhook signature' } };
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return { status: 400, body: { error: 'Invalid JSON payload' } };
  }

  if (payload?.test === true && String(env?.ALLOW_TEST_WEBHOOKS) === 'false') {
    return { status: 200, body: { ignored: true, reason: 'test-mode-disabled' } };
  }

  const invoiceId = String(payload?.invoice ?? '');
  if (!invoiceId) {
    return { status: 400, body: { error: 'Missing invoice field' } };
  }

  const order = await env.DB.prepare(
    `SELECT invoice, account_id, recipient, amount_units, network, status
     FROM invoices
     WHERE invoice = ?1`,
  )
    .bind(invoiceId)
    .first();

  if (!order) {
    return { status: 404, body: { error: 'Invoice not found' } };
  }

  // NOTE: Do NOT compare payload.token against 'ALIEN' — Alien webhook v3
  // normalizes native Aliencoin on network 'alien' to token: 'native'.
  if (
    payload.recipient !== order.recipient ||
    String(payload.amount) !== String(order.amount_units) ||
    payload.network !== order.network
  ) {
    return { status: 400, body: { error: 'Payload does not match invoice' } };
  }

  // Idempotency: ignore already-processed webhooks cleanly.
  if (order.status === 'finalized' || order.status === 'failed') {
    return { status: 200, body: { success: true, duplicate: true } };
  }

  if (payload.status === 'failed') {
    await env.DB.prepare(
      `UPDATE invoices SET status = 'failed', tx_hash = ?1, is_test = ?2, finalized_at = ?3
       WHERE invoice = ?4 AND status = 'pending'`,
    )
      .bind(payload.txHash ?? null, payload.test ? 1 : 0, now, invoiceId)
      .run();
    return { status: 200, body: { success: true, status: 'failed' } };
  }

  if (payload.status !== 'finalized') {
    return { status: 400, body: { error: `Unknown webhook status: ${payload.status}` } };
  }

  const account = await env.DB.prepare(
    `SELECT available_units FROM accounts WHERE account_id = ?1`,
  )
    .bind(order.account_id)
    .first();

  if (!account) {
    return { status: 404, body: { error: 'Account not found for invoice' } };
  }

  const nextAvailable = (
    toBigIntUnits(account.available_units) + toBigIntUnits(order.amount_units)
  ).toString();

  // Conditional update ensures a re-delivered webhook never credits twice.
  const updateResult = await env.DB.prepare(
    `UPDATE invoices
     SET status = 'finalized', tx_hash = ?1, is_test = ?2, finalized_at = ?3
     WHERE invoice = ?4 AND status = 'pending'`,
  )
    .bind(payload.txHash ?? null, payload.test ? 1 : 0, now, invoiceId)
    .run();

  if ((updateResult.meta?.changes ?? 0) === 0) {
    return { status: 200, body: { success: true, duplicate: true } };
  }

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE accounts SET available_units = ?1, updated_at = ?2 WHERE account_id = ?3`,
    ).bind(nextAvailable, now, order.account_id),
    env.DB.prepare(
      `INSERT INTO ledger_entries (id, account_id, kind, amount_units, ref_id, created_at)
       VALUES (?1, ?2, 'deposit', ?3, ?4, ?5)`,
    ).bind(
      crypto.randomUUID(),
      order.account_id,
      order.amount_units,
      invoiceId,
      now,
    ),
  ]);

  return {
    status: 200,
    body: {
      success: true,
      status: 'finalized',
      invoice: invoiceId,
      creditedUnits: order.amount_units,
    },
  };
}
