import { createAuthClient } from '@alien-id/miniapps-auth-client';
import { DEFAULT_MINIAPP_ADDRESS, DEFAULT_SSO_BASE_URL } from './config.js';

let cachedClient = null;
let cachedKey = '';

function getConfiguredAudiences(env) {
  const audiences = [
    env?.ALIEN_MINIAPP_ADDRESS || DEFAULT_MINIAPP_ADDRESS,
    env?.ALIEN_SSO_PROVIDER_ADDRESS || '',
  ]
    .map((val) => String(val).trim())
    .filter(Boolean);
  return [...new Set(audiences)];
}

function getAuthClient(env) {
  const audiences = getConfiguredAudiences(env);
  const issuer = String(env?.ALIEN_SSO_BASE_URL || DEFAULT_SSO_BASE_URL)
    .trim()
    .replace(/\/+$/, '');
  const key = `${issuer}|${audiences.join(',')}`;

  if (!cachedClient || cachedKey !== key) {
    cachedClient = createAuthClient({
      audience: audiences,
      issuer,
      jwksUrl: `${issuer}/oauth/jwks`,
    });
    cachedKey = key;
  }

  return cachedClient;
}

export async function verifyBearerRequest(request, env) {
  const header = request.headers.get('Authorization') ?? '';
  if (!header.startsWith('Bearer ')) {
    const err = new Error('Missing Authorization Bearer token');
    err.status = 401;
    throw err;
  }

  const token = header.slice(7).trim();
  if (!token) {
    const err = new Error('Empty Authorization Bearer token');
    err.status = 401;
    throw err;
  }

  try {
    const client = getAuthClient(env);
    const claims = await client.verifyToken(token);
    const miniAppAddress = env?.ALIEN_MINIAPP_ADDRESS || DEFAULT_MINIAPP_ADDRESS;
    const rawAud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const providerAud = rawAud.includes(miniAppAddress)
      ? miniAppAddress
      : rawAud.find((aud) => aud !== claims.iss) ?? rawAud[0];

    return {
      subject: claims.sub,
      issuer: claims.iss,
      providerAud,
      isMiniApp: providerAud === miniAppAddress,
      claims,
    };
  } catch (cause) {
    const err = new Error('Invalid or expired Alien token');
    err.status = 401;
    err.cause = cause;
    throw err;
  }
}

export async function findOrCreateAccount(db, identity, now = Date.now()) {
  const existing = await db
    .prepare(
      `SELECT a.account_id, a.display_label, a.available_units, a.escrowed_units, a.pending_withdrawal_units
       FROM identities i
       JOIN accounts a ON a.account_id = i.account_id
       WHERE i.provider_aud = ?1 AND i.subject = ?2`,
    )
    .bind(identity.providerAud, identity.subject)
    .first();

  if (existing) {
    return existing;
  }

  const accountId = crypto.randomUUID();
  await db.batch([
    db
      .prepare(
        `INSERT INTO accounts (account_id, display_label, available_units, escrowed_units, pending_withdrawal_units, created_at, updated_at)
         VALUES (?1, ?2, '0', '0', '0', ?3, ?3)`,
      )
      .bind(accountId, identity.subject.slice(0, 12), now),
    db
      .prepare(
        `INSERT INTO identities (provider_aud, subject, issuer, account_id, linked_at)
         VALUES (?1, ?2, ?3, ?4, ?5)`,
      )
      .bind(
        identity.providerAud,
        identity.subject,
        identity.issuer,
        accountId,
        now,
      ),
  ]);

  return {
    account_id: accountId,
    display_label: identity.subject.slice(0, 12),
    available_units: '0',
    escrowed_units: '0',
    pending_withdrawal_units: '0',
  };
}
