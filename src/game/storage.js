const STORAGE_PREFIX = 'toonman:save:v1:';

function sanitizeSubject(subject) {
  const raw = String(subject ?? '').trim();
  if (!raw) return 'guest';
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'guest';
}

export function defaultSaveData() {
  return {
    bestScore: 0,
    bestDistance: 0,
    bestCombo: 1,
    bestDistrict: 1,
    totalShards: 0,
    totalStomps: 0,
    runsPlayed: 0,
  };
}

export function createSaveStore(initialSubject = 'guest') {
  let subject = sanitizeSubject(initialSubject);
  let data = load();

  function key() {
    return `${STORAGE_PREFIX}${subject}`;
  }

  function load() {
    const base = defaultSaveData();
    try {
      const raw = window.localStorage.getItem(key());
      if (!raw) return base;
      const parsed = JSON.parse(raw);
      return {
        bestScore: Math.max(0, Number(parsed.bestScore) || 0),
        bestDistance: Math.max(0, Number(parsed.bestDistance) || 0),
        bestCombo: Math.max(1, Number(parsed.bestCombo) || 1),
        bestDistrict: Math.max(1, Number(parsed.bestDistrict) || 1),
        totalShards: Math.max(0, Number(parsed.totalShards) || 0),
        totalStomps: Math.max(0, Number(parsed.totalStomps) || 0),
        runsPlayed: Math.max(0, Number(parsed.runsPlayed) || 0),
      };
    } catch {
      return base;
    }
  }

  function persist() {
    try {
      window.localStorage.setItem(key(), JSON.stringify(data));
    } catch {
      // Ignore storage errors (private mode / quota)
    }
  }

  function setSubject(nextSubject) {
    subject = sanitizeSubject(nextSubject);
    data = load();
    return { ...data };
  }

  function recordRun(summary) {
    const isNewBest = summary.score > data.bestScore;
    data = {
      bestScore: Math.max(data.bestScore, summary.score),
      bestDistance: Math.max(data.bestDistance, summary.distance),
      bestCombo: Math.max(data.bestCombo, summary.bestCombo),
      bestDistrict: Math.max(data.bestDistrict, summary.district),
      totalShards: data.totalShards + Math.max(0, summary.shards),
      totalStomps: data.totalStomps + Math.max(0, summary.stomps),
      runsPlayed: data.runsPlayed + 1,
    };
    persist();
    return { save: { ...data }, isNewBest };
  }

  return {
    setSubject,
    getData: () => ({ ...data }),
    recordRun,
    get subject() {
      return subject;
    },
  };
}
