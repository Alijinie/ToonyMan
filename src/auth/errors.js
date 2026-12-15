export class AuthFlowError extends Error {
  constructor(code, message, options = {}) {
    super(message, options);
    this.name = 'AuthFlowError';
    this.code = code;
  }
}

export function classifyPollError(error) {
  if (error instanceof AuthFlowError) return error.code;

  const message = `${error?.message ?? ''}`.toLowerCase();
  const status = Number(error?.status ?? error?.response?.status);

  if (
    status === 404 ||
    status === 409 ||
    status === 410 ||
    /\b(404|409|410)\b/.test(message) ||
    /not found|conflict|gone/.test(message)
  ) {
    return 'poll-expired';
  }

  if (
    /state mismatch|issuer mismatch|missing state|invalid response|validation/.test(
      message,
    )
  ) {
    return 'poll-failed';
  }

  return 'network';
}
