// Data layer. Two interchangeable backends with the same interface:
//   load() → { players, entries }
//   exec(op) → applies one write op ({ t: 'addPlayer' | 'updatePlayer' | 'addEntry' | 'updateEntry' | 'deleteEntry', … })
//   subscribe(cb) → cb() whenever data changes elsewhere
//
// CloudStore (Supabase) queues writes in an outbox when offline and syncs later,
// so logging at the gym with bad signal never loses a set.

const SUPABASE_ESM = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
const LOCAL_KEY = 'pu.data.v1';
const CACHE_KEY = 'pu.cache.v1';
const OUTBOX_KEY = 'pu.outbox.v1';

const readJSON = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
const writeJSON = (key, value) => localStorage.setItem(key, JSON.stringify(value));

/** Pure: returns new arrays with the ops applied. */
export function applyOps(data, ops) {
  let players = [...data.players];
  let entries = [...data.entries];
  for (const op of ops) {
    switch (op.t) {
      case 'addPlayer':
        if (!players.some((p) => p.id === op.v.id)) players.push(op.v);
        break;
      case 'updatePlayer':
        players = players.map((p) => (p.id === op.id ? { ...p, ...op.patch } : p));
        break;
      case 'addEntry':
        if (!entries.some((e) => e.id === op.v.id)) entries.push(op.v);
        break;
      case 'updateEntry':
        entries = entries.map((e) => (e.id === op.id ? { ...e, ...op.patch } : e));
        break;
      case 'deleteEntry':
        entries = entries.filter((e) => e.id !== op.id);
        break;
    }
  }
  return { players, entries };
}

class LocalStore {
  mode = 'local';
  offline = false;
  async init() {}
  async load() {
    return readJSON(LOCAL_KEY, { players: [], entries: [] });
  }
  async exec(op) {
    writeJSON(LOCAL_KEY, applyOps(await this.load(), [op]));
  }
  async seed(data) {
    writeJSON(LOCAL_KEY, data);
  }
  subscribe(cb) {
    window.addEventListener('storage', (e) => e.key === LOCAL_KEY && cb());
  }
}

class CloudStore {
  mode = 'cloud';
  offline = false;
  outbox = readJSON(OUTBOX_KEY, []);

  constructor(cfg) {
    this.cfg = cfg;
  }

  async init() {
    const { createClient } = await import(SUPABASE_ESM);
    this.sb = createClient(this.cfg.SUPABASE_URL, this.cfg.SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    window.addEventListener('online', () => this.flush().then(() => this.onChange?.()));
  }

  async load() {
    await this.flush();
    let data;
    try {
      const { data: players, error } = await this.sb.from('players').select('*').order('created_at');
      if (error) throw error;
      const entries = [];
      const PAGE = 1000;
      for (let from = 0; ; from += PAGE) {
        const { data: rows, error: err } = await this.sb
          .from('entries')
          .select('id,player_id,day,reps,created_at')
          .order('id')
          .range(from, from + PAGE - 1);
        if (err) throw err;
        entries.push(...rows);
        if (rows.length < PAGE) break;
      }
      data = { players, entries };
      writeJSON(CACHE_KEY, data);
      this.offline = false;
    } catch (err) {
      const cached = readJSON(CACHE_KEY, null);
      if (!cached) throw err;
      data = cached;
      this.offline = true;
    }
    return applyOps(data, this.outbox);
  }

  async run(op) {
    const { sb } = this;
    let res;
    if (op.t === 'addPlayer') res = await sb.from('players').insert(op.v);
    else if (op.t === 'updatePlayer') res = await sb.from('players').update(op.patch).eq('id', op.id);
    else if (op.t === 'addEntry') res = await sb.from('entries').insert(op.v);
    else if (op.t === 'updateEntry') res = await sb.from('entries').update(op.patch).eq('id', op.id);
    else if (op.t === 'deleteEntry') res = await sb.from('entries').delete().eq('id', op.id);
    // 23505 = duplicate key: the row already made it to the server (e.g. a retried insert).
    if (res?.error && res.error.code !== '23505') throw res.error;
  }

  isNetworkError(err) {
    return !navigator.onLine || /fetch|network|load failed|timeout/i.test(err?.message || '');
  }

  queue(op) {
    this.outbox.push(op);
    writeJSON(OUTBOX_KEY, this.outbox);
  }

  async exec(op) {
    if (this.outbox.length) {
      // Keep ordering: something is already waiting to sync.
      this.queue(op);
      this.flush();
      return { queued: true };
    }
    try {
      await this.run(op);
    } catch (err) {
      if (!this.isNetworkError(err)) throw err;
      this.queue(op);
      this.offline = true;
      return { queued: true };
    }
  }

  async flush() {
    if (this.flushing || !this.outbox.length) return;
    this.flushing = true;
    try {
      while (this.outbox.length) {
        try {
          await this.run(this.outbox[0]);
        } catch (err) {
          if (this.isNetworkError(err)) break;
          console.warn('Dropping op the server rejected', this.outbox[0], err);
        }
        this.outbox.shift();
        writeJSON(OUTBOX_KEY, this.outbox);
      }
    } finally {
      this.flushing = false;
    }
  }

  subscribe(cb) {
    this.onChange = cb;
    this.sb
      .channel('pushups')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'entries' }, () => cb())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players' }, () => cb())
      .subscribe();
  }
}

export async function createStore(cfg) {
  const store = cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY ? new CloudStore(cfg) : new LocalStore();
  await store.init();
  return store;
}
