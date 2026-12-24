import { describe, expect, it } from 'vitest';
import { handlePaymentWebhook } from './webhook.js';

function bytesToHex(bytes) {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function generateEd25519Keypair() {
  const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ]);
  const rawPub = await crypto.subtle.exportKey('raw', keyPair.publicKey);
  return {
    publicKeyHex: bytesToHex(rawPub),
    privateKey: keyPair.privateKey,
  };
}

async function signBody(privateKey, rawBody) {
  const sig = await crypto.subtle.sign(
    'Ed25519',
    privateKey,
    new TextEncoder().encode(rawBody),
  );
  return bytesToHex(sig);
}

function createFakeDb(initialInvoice, initialAvailable = '0') {
  const invoices = new Map([[initialInvoice.invoice, { ...initialInvoice }]]);
  const accounts = new Map([
    [initialInvoice.account_id, { available_units: initialAvailable }],
  ]);
  const ledger = [];

  return {
    invoices,
    accounts,
    ledger,
    prepare(sql) {
      return {
        _params: [],
        bind(...params) {
          this._params = params;
          return this;
        },
        async first() {
          if (sql.includes('FROM invoices')) {
            return invoices.get(this._params[0]) ?? null;
          }
          if (sql.includes('FROM accounts')) {
            return accounts.get(this._params[0]) ?? null;
          }
          return null;
        },
        async run() {
          if (sql.includes('UPDATE invoices') && sql.includes("status = 'finalized'")) {
            const [txHash, isTest, finalizedAt, invoiceId] = this._params;
            const inv = invoices.get(invoiceId);
            if (!inv || inv.status !== 'pending') {
              return { meta: { changes: 0 } };
            }
            inv.status = 'finalized';
            inv.tx_hash = txHash;
            inv.is_test = isTest;
            inv.finalized_at = finalizedAt;
            return { meta: { changes: 1 } };
          }
          if (sql.includes('UPDATE accounts')) {
            const [available, , accountId] = this._params;
            accounts.set(accountId, { available_units: available });
            return { meta: { changes: 1 } };
          }
          if (sql.includes('INSERT INTO ledger_entries')) {
            ledger.push(this._params);
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        },
      };
    },
    async batch(statements) {
      for (const stmt of statements) {
        await stmt.run();
      }
    },
  };
}

describe('Alien Payments v3 webhook verification', () => {
  const baseInvoice = {
    invoice: 'inv-uuid-1234',
    account_id: 'acc-1',
    recipient: '0000000e040000000000209d894165ef',
    amount_units: '5000000000',
    network: 'alien',
    status: 'pending',
  };

  it('accepts a valid Ed25519 signature with normalized token="native" and credits once', async () => {
    const { publicKeyHex, privateKey } = await generateEd25519Keypair();
    const db = createFakeDb(baseInvoice, '1000000000');
    const env = { DB: db, WEBHOOK_PUBLIC_KEY: publicKeyHex, ALLOW_TEST_WEBHOOKS: 'true' };

    const rawBody = JSON.stringify({
      invoice: baseInvoice.invoice,
      recipient: baseInvoice.recipient,
      amount: baseInvoice.amount_units,
      decimals: 9,
      token: 'native',
      network: 'alien',
      status: 'finalized',
      txHash: '0xtxhash',
      test: false,
    });
    const sig = await signBody(privateKey, rawBody);

    const makeReq = () =>
      new Request('https://toon-man-api.sbagambisa.workers.dev/api/webhooks/payment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Version': '3',
          'X-Webhook-Signature': sig,
        },
        body: rawBody,
      });

    const first = await handlePaymentWebhook(makeReq(), env);
    expect(first.status).toBe(200);
    expect(first.body.creditedUnits).toBe('5000000000');
    expect(db.accounts.get('acc-1').available_units).toBe('6000000000');
    expect(db.ledger).toHaveLength(1);

    // Duplicate delivery is safely ignored (idempotent).
    const second = await handlePaymentWebhook(makeReq(), env);
    expect(second.status).toBe(200);
    expect(second.body.duplicate).toBe(true);
    expect(db.accounts.get('acc-1').available_units).toBe('6000000000');
    expect(db.ledger).toHaveLength(1);
  });

  it('rejects unsupported webhook version or tampered signature', async () => {
    const { publicKeyHex, privateKey } = await generateEd25519Keypair();
    const db = createFakeDb(baseInvoice);
    const env = { DB: db, WEBHOOK_PUBLIC_KEY: publicKeyHex };

    const rawBody = JSON.stringify({
      invoice: baseInvoice.invoice,
      recipient: baseInvoice.recipient,
      amount: baseInvoice.amount_units,
      decimals: 9,
      token: 'native',
      network: 'alien',
      status: 'finalized',
      test: false,
    });
    const sig = await signBody(privateKey, rawBody);

    const badVersion = await handlePaymentWebhook(
      new Request('https://toon-man-api.sbagambisa.workers.dev/api/webhooks/payment', {
        method: 'POST',
        headers: {
          'X-Webhook-Version': '2',
          'X-Webhook-Signature': sig,
        },
        body: rawBody,
      }),
      env,
    );
    expect(badVersion.status).toBe(400);

    const tampered = await handlePaymentWebhook(
      new Request('https://toon-man-api.sbagambisa.workers.dev/api/webhooks/payment', {
        method: 'POST',
        headers: {
          'X-Webhook-Version': '3',
          'X-Webhook-Signature': sig,
        },
        body: rawBody.replace('5000000000', '9999000000'),
      }),
      env,
    );
    expect(tampered.status).toBe(401);
    expect(db.accounts.get('acc-1').available_units).toBe('0');
  });
});
