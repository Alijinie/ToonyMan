export class ApiError extends Error {
  constructor(status, message, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export function createApiClient({
  baseUrl,
  getToken = () => null,
  fetchImpl = (...args) => fetch(...args),
}) {
  const normalizedBase = String(baseUrl ?? '').replace(/\/+$/, '');

  async function requestJson(path, { method = 'GET', body, auth = true } = {}) {
    if (!normalizedBase) {
      throw new ApiError(0, 'Arena API is not configured yet.');
    }

    const headers = {
      Accept: 'application/json',
    };

    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    if (auth) {
      const token = await getToken();
      if (!token) {
        throw new ApiError(401, 'Sign in required to access Arena features.');
      }
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetchImpl(`${normalizedBase}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { message: text };
      }
    }

    if (!response.ok) {
      throw new ApiError(
        response.status,
        data?.error ?? data?.message ?? `Request failed (${response.status})`,
        data,
      );
    }

    return data;
  }

  return {
    get enabled() {
      return Boolean(normalizedBase);
    },
    getMe() {
      return requestJson('/api/me');
    },
    createLinkCode() {
      return requestJson('/api/link/create', { method: 'POST' });
    },
    redeemLinkCode(code) {
      return requestJson('/api/link/redeem', {
        method: 'POST',
        body: { code },
      });
    },
    createInvoice(tierId) {
      return requestJson('/api/invoices', {
        method: 'POST',
        body: { tierId },
      });
    },
    getPools() {
      return requestJson('/api/pools');
    },
    getPool(poolId) {
      return requestJson(`/api/pools/${encodeURIComponent(poolId)}`);
    },
    joinPool(poolId) {
      return requestJson(`/api/pools/${encodeURIComponent(poolId)}/join`, {
        method: 'POST',
      });
    },
    startRun({ poolId }) {
      return requestJson('/api/runs/start', {
        method: 'POST',
        body: { poolId },
      });
    },
    finishRun({ runId, inputLog, claimedSummary }) {
      return requestJson('/api/runs/finish', {
        method: 'POST',
        body: { runId, inputLog, claimedSummary },
      });
    },
    requestWithdrawal({ amountUnits, destination }) {
      return requestJson('/api/withdrawals', {
        method: 'POST',
        body: { amountUnits: String(amountUnits), destination },
      });
    },
  };
}
