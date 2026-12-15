import { describe, expect, it } from 'vitest';
import { AuthFlowError, classifyPollError } from './errors.js';

describe('classifyPollError', () => {
  it('returns an existing flow error code unchanged', () => {
    expect(
      classifyPollError(new AuthFlowError('network', 'Already classified')),
    ).toBe('network');
  });

  it.each([404, 409, 410])('treats HTTP %i as an expired request', (status) => {
    const error = new Error('Request failed');
    error.response = { status };
    expect(classifyPollError(error)).toBe('poll-expired');
  });

  it('uses status text when the HTTP status is unavailable', () => {
    expect(classifyPollError(new Error('Poll failed: Not Found'))).toBe(
      'poll-expired',
    );
    expect(classifyPollError(new Error('Poll failed: Conflict'))).toBe(
      'poll-expired',
    );
  });

  it('treats state and validation failures as terminal', () => {
    expect(classifyPollError(new Error('state mismatch'))).toBe('poll-failed');
    expect(classifyPollError(new Error('invalid response body'))).toBe(
      'poll-failed',
    );
  });

  it('treats unknown failures as network errors', () => {
    expect(classifyPollError(new Error('Failed to fetch'))).toBe('network');
    expect(classifyPollError(null)).toBe('network');
  });
});
