// Runs the engine away from the page, keeps the library in this browser's storage, and talks to AniList.
import init, { start, call, reply, save } from './engine/engine.js';

const PACE = 2100; // AniList allows 30 requests a minute.
const SOON = 4000;
const LATER = 15000; // For many changes in a row.
const MOST_CHANGES = 20; // In a minute, which leaves room for the downloads.
const CHANGES = new Set(['own', 'plus', 'restore', 'set', 'remove', 'plan', 'seen', 'add']);
const LOADS = new Set(['load_season', 'load_week', 'load_makers', 'load_reading', 'load_friend', 'load_friends']);
const LOCAL = new Set(['dismiss', 'undismiss', 'flag', 'connect', 'disconnect', 'login']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tell = m => postMessage(m);

let sent = []; // When the latest changes went out.
let closed = 0; // Until when AniList takes no more.
self.host = {
  today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },
  // Waits for the answer, so that a change is sent exactly once.
  send(url, token, body) {
    const now = Date.now();
    sent = sent.filter(t => now - t < 60000);
    if (now < closed || sent.length >= MOST_CHANGES) {
      closed = Math.max(closed, sent.length ? sent[0] + 61000 : 0);
      return '429\n{}';
    }
    sent.push(now);
    try {
      const x = new XMLHttpRequest();
      x.open('POST', url, false);
      x.timeout = 20000;
      x.setRequestHeader('Content-Type', 'application/json');
      x.setRequestHeader('Accept', 'application/json');
      if (token) x.setRequestHeader('Authorization', `Bearer ${token}`);
      x.send(body);
      if (x.status === 429) closed = now + 61000;
      return `${x.status}\n${x.responseText}`;
    } catch {
      return '';
    }
  },
};

// --- storage ---

let files;
const openFiles = () => new Promise((ok, no) => {
  const r = indexedDB.open('animetracker', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('files');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
const inFiles = (mode, work) => new Promise((ok, no) => {
  const t = files.transaction('files', mode);
  const r = work(t.objectStore('files'));
  t.oncomplete = () => ok(r.result);
  t.onerror = t.onabort = () => no(t.error);
});

let mine = false; // Only one tab may write the library.
let saving = null;
let again = false;
/** Resolves once everything up to now is stored. */
function store() {
  if (!mine) return Promise.resolve();
  if (saving) {
    again = true;
    return saving;
  }
  saving = (async () => {
    do {
      again = false;
      const bytes = save();
      if (bytes.length) await inFiles('readwrite', f => f.put(bytes, 'library'));
    } while (again && mine);
  })().catch(e => tell({ trouble: `This browser couldn't store your library: ${e?.message || e}` })).finally(() => { saving = null; });
  return saving;
}

// --- one tab at a time ---

const channel = new BroadcastChannel('animetracker');
let release = null;
channel.onmessage = async e => {
  if (e.data !== 'release' || !release) return;
  await store();
  mine = false;
  release();
  release = null;
  tell({ taken: true });
};

/** True once this tab holds the library; false if another tab kept it for `patience` ms. */
function hold(options) {
  return new Promise(ok => {
    navigator.locks.request('animetracker', options, () => {
      mine = true;
      ok(true);
      return new Promise(r => { release = r; });
    }).catch(() => {
      if (mine) {
        mine = false;
        release = null;
        tell({ taken: true });
      }
      ok(false);
    });
  });
}

// --- running operations ---

let jobs = 0;
/** Runs one operation of the engine, with the downloads it asks for. */
async function run(op, args = {}, patient = false) {
  const job = ++jobs;
  for (;;) {
    const r = JSON.parse(call(job, op, JSON.stringify(args)));
    if (!r.fetch) return r;
    const a = await download(r.fetch, patient);
    reply(job, r.fetch.body, a.status, a.text);
  }
}

async function download({ url, token, body }, patient) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  for (let tries = 0; ; tries++) {
    try {
      const r = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(30000) });
      if (r.status === 429 && patient && tries < 3) {
        await sleep(1000 * Math.min(90, Number(r.headers.get('Retry-After')) || 60));
        continue;
      }
      return { status: r.status, text: await r.text() };
    } catch (e) {
      return { status: 0, text: String(e) };
    }
  }
}

let syncing = null;
let collecting = false;
let loading = 0; // Downloads someone is looking at. Collecting waits for those.
let timer = 0;
let lastSync = 0;
let unsent = false;

function soon(ms = SOON) {
  clearTimeout(timer);
  timer = setTimeout(sync, ms);
}

function sync() {
  clearTimeout(timer);
  return syncing ??= (async () => {
    tell({ syncing: true });
    unsent = false;
    const r = await run('sync', {}, true);
    lastSync = Date.now();
    await store();
    tell({ syncing: false, changed: true });
    if (r.error) return r;
    if (r.ok?.wait) {
      soon(Math.max(SOON, closed - Date.now()));
      return { error: 'AniList takes only so many changes a minute. The rest is sent in a moment.' };
    }
    collect();
    return r;
  })().catch(crashed).finally(() => {
    syncing = null;
    if (unsent) soon(Math.max(SOON, closed - Date.now()));
  });
}

/** Details, sequels and titles to recommend: many small steps, minutes the first time. */
async function collect() {
  if (collecting) return;
  collecting = true;
  let steps = 0;
  try {
    for (;;) {
      while (loading || closed > Date.now()) await sleep(200);
      const r = await run('collect', {}, true);
      if (r.error || !r.ok?.more) break;
      steps++;
      if (steps % 4 === 0) {
        await store();
        tell({ changed: true, quiet: true });
      }
      await sleep(PACE);
      if (!mine) return;
    }
    if (steps) {
      await store();
      tell({ changed: true });
    }
  } catch (e) {
    crashed(e);
  } finally {
    collecting = false;
  }
}

function crashed(e) {
  console.error(e);
  mine = false; // Whatever is in memory now may be damaged, so it must not be stored.
  tell({ crashed: true });
  return { error: 'AnimeTracker ran into a problem. Reload the page.' };
}

async function open() {
  files ??= await openFiles();
  const bytes = await inFiles('readonly', f => f.get('library'));
  start(bytes || new Uint8Array());
  tell({ ready: true });
}

const engine = init();

onmessage = async ({ data }) => {
  const { id, op, args } = data;
  try {
    if (op === 'open') {
      await engine;
      let ok;
      if (args.take) {
        channel.postMessage('release');
        ok = await hold({ signal: AbortSignal.timeout(3000) }) || await hold({ steal: true });
      } else ok = await hold({ signal: AbortSignal.timeout(1200) });
      if (ok) await open();
      else tell({ busy: true });
      return;
    }
    if (!mine) return tell({ id, error: 'AnimeTracker is open in another tab.' });
    if (op === 'refresh') { // The page came to the front, or the connection is back.
      if (args.force && syncing) syncing.then(r => { if (r?.error) sync(); }); // That one may have started without a connection.
      else if (Date.now() - lastSync > (args.force ? 0 : 5 * 60000)) sync();
      return;
    }
    if (op === 'leave') { // The page is being hidden, and the browser may stop it.
      if (unsent) sync();
      return;
    }
    if (op === 'sync') return tell({ id, ...(await sync()) });
    loading += LOADS.has(op);
    const r = await run(op, args, LOADS.has(op)).finally(() => { loading -= LOADS.has(op); });
    if (CHANGES.has(op) || LOCAL.has(op) || LOADS.has(op)) {
      await store();
      if (!r.error && CHANGES.has(op)) {
        unsent = true;
        soon(args.later ? LATER : SOON);
      }
    }
    if (op === 'login' && !r.error) sync();
    if (op === 'flag' && args.key === 'adult') collect();
    tell({ id, ...r });
  } catch (e) {
    tell({ id, ...crashed(e) });
  }
};

setInterval(() => { if (mine) sync(); }, 15 * 60000);
