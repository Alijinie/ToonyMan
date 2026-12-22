import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSaveStore } from './storage.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    clear: () => map.clear(),
  };
}

describe('createSaveStore', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { localStorage: createMemoryStorage() });
  });

  it('persists separate personal bests per Alien SSO subject', () => {
    const store = createSaveStore('alien:alice');
    const first = store.recordRun({
      score: 420,
      distance: 120,
      bestCombo: 4,
      district: 2,
      shards: 18,
      stomps: 2,
    });
    expect(first.isNewBest).toBe(true);
    expect(store.getData().bestScore).toBe(420);
    expect(store.getData().runsPlayed).toBe(1);

    store.setSubject('alien:bob');
    expect(store.getData().bestScore).toBe(0);
    expect(store.getData().runsPlayed).toBe(0);

    store.setSubject('alien:alice');
    expect(store.getData().bestScore).toBe(420);
    expect(store.getData().bestDistrict).toBe(2);
    expect(store.getData().totalShards).toBe(18);
  });
});
