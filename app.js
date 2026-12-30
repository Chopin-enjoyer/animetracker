// The pages. Everything they show and change goes through the engine in worker.js.
import { CLIENT_ID } from './config.js';

const $ = id => document.getElementById(id);
const main = $('main');

/** Builds an element. Text is always set as text, never as HTML. */
function h(tag, props, ...inside) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'value' || k === 'checked') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...inside.flat().filter(x => x != null && x !== false && x !== ''));
  return e;
}
const button = (text, onclick, kind, more) => h('button', { type: 'button', class: kind, onclick, ...more }, text);
const link = (text, href, kind = 'button quiet') => h('a', { href, target: '_blank', rel: 'noopener', class: kind }, text);
const site = m => `https://anilist.co/${m.manga ? 'manga' : 'anime'}/${m.id}`;
const cover = m => /^https:\/\/s4\.anilist\.co\//.test(m.cover || '')
  ? h('img', { class: 'cover', src: m.cover, alt: '', loading: 'lazy', decoding: 'async' }) : h('div', { class: 'cover' });
const dots = (...parts) => parts.filter(Boolean).join('  ·  ');

// --- the engine ---

const worker = new Worker('./worker.js', { type: 'module' });
const waiting = new Map();
let calls = 0;
function ask(op, args = {}) {
  return new Promise((ok, no) => {
    waiting.set(++calls, { ok, no });
    worker.postMessage({ id: calls, op, args });
  });
}
/** For buttons: shows what went wrong, and returns undefined then. */
async function tryAsk(op, args) {
  try {
    return await ask(op, args) ?? {};
  } catch (e) {
    toast(e.message);
  }
}
/** Makes a change, then shows the page as it is now. */
async function change(op, args) {
  const r = await tryAsk(op, args);
  if (r) await refresh();
  return r;
}

worker.onerror = e => {
  e.preventDefault();
  stop('AnimeTracker couldn\'t start', 'This browser may be too old for it, or part of the app didn\'t load. Check your connection and reload.', button('Reload', () => location.reload(), 'primary'));
};
worker.onmessage = ({ data: m }) => {
  if (m.id) {
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (!w) return;
    return m.error ? w.no(new Error(m.error)) : w.ok(m.ok);
  }
  if (m.ready) return begin();
  if (m.busy) return stop('AnimeTracker is open in another tab', 'Only one tab at a time can change your library.', button('Use it here', take, 'primary'));
  if (m.taken) return stop('AnimeTracker moved to another tab', 'Only one tab at a time can change your library.', button('Use it here', () => location.reload(), 'primary'));
  if (m.crashed) return stop('AnimeTracker ran into a problem', 'Your list on AniList is safe. Reload to continue.', button('Reload', () => location.reload(), 'primary'));
  if (m.trouble) return toast(m.trouble);
  if ('syncing' in m) {
    syncing = m.syncing;
    const s = $('sync');
    if (s && syncing) s.textContent = 'Syncing…';
  }
  if (m.changed) refresh();
};
function take() {
  main.replaceChildren(h('p', { class: 'soft' }, 'Opening your library…'));
  worker.postMessage({ op: 'open', args: { take: true } });
}

let stopped = false;
function stop(title, text, action) {
  stopped = true;
  running = false;
  document.querySelectorAll('dialog').forEach(d => d.remove());
  main.replaceChildren(h('div', { class: 'box' }, h('h1', null, title), h('p', { class: 'soft' }, text), action));
}

// --- messages ---

let toastTimer;
function toast(text, action, run) {
  clearTimeout(toastTimer);
  const hide = () => {
    $('toast').replaceChildren();
    if ($('toast').matches(':popover-open')) $('toast').hidePopover();
  };
  $('toast').replaceChildren(h('div', null, h('span', null, text), action ? button(action, () => { hide(); run(); }) : null));
  // A popover is drawn above an open dialog.
  $('toast').popover = 'manual';
  if ($('toast').matches(':popover-open')) $('toast').hidePopover();
  $('toast').showPopover?.();
  toastTimer = setTimeout(hide, action ? 8000 : 5000);
}

// --- pages ---

const ICONS = {
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  library: 'M5 4v16M10 4v16M15 4.5l4 15',
  sequels: 'M4 5l7 7-7 7zM13 5l7 7-7 7z',
  discover: 'M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4z',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
};
const PAGES = { home: ['Home', home], library: ['Library', library], sequels: ['Sequels', sequels], discover: ['Discover', discover], settings: ['Settings', settings] };
const view = {
  library: { manga: false, status: 1, sort: 0, search: '' },
  sequels: { manga: false, later: false },
  discover: { manga: false, mode: 2 },
};
let info = {}; // What the engine's "home" says: account, settings and what's in progress.
let running = false;
let syncing = false;
let page = 'home';
let ticket = 0;
let shown = '';

function icon(d) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  for (const [k, v] of Object.entries({ d, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) p.setAttribute(k, v);
  s.append(p);
  return s;
}

function drawNav() {
  $('nav').replaceChildren(
    h('div', { class: 'name' }, h('img', { src: 'icon.svg', alt: '' }), 'AnimeTracker'),
    ...Object.entries(PAGES).map(([id, [name]]) => h('a', { href: `#${id}`, 'aria-current': id === page ? 'page' : null }, icon(ICONS[id]), name)));
}

/** Draws the page again if what it shows has changed. */
async function refresh() {
  if (!running) return;
  const mine = ++ticket;
  try {
    const now = await ask('home');
    // The page says "5 min ago"; that alone is no reason to draw it again.
    const data = await PAGES[page][1].load?.(now);
    if (mine !== ticket || !running) return;
    info = now;
    const key = JSON.stringify([page, page === 'discover' ? now.reasons : now, data, view[page]]);
    if (key === shown) return;
    shown = key;
    const typing = document.activeElement?.id === 'search' && $('search');
    const at = typing ? [typing.selectionStart, typing.selectionEnd] : null;
    const top = scrollY;
    main.replaceChildren(...[PAGES[page][1](data)].flat().filter(Boolean));
    if (at && $('search')) {
      $('search').focus({ preventScroll: true });
      $('search').setSelectionRange(...at);
    }
    scrollTo(0, top);
  } catch (e) {
    if (mine === ticket) toast(e.message);
  }
}

function go() {
  const id = location.hash.slice(1);
  page = PAGES[id] ? id : 'home';
  document.title = page === 'home' ? 'AnimeTracker' : `${PAGES[page][0]} – AnimeTracker`;
  drawNav();
  scrollTo(0, 0);
  if (running) refresh().then(() => scrollTo(0, 0));
}
addEventListener('hashchange', () => { if (!stopped) go(); });

/** A row of choices, one of them on. */
const tabs = (label, names, on, pick) => h('div', { class: 'tabs', role: 'group', 'aria-label': label },
  names.map((n, i) => button(n, () => pick(i), null, { 'aria-pressed': String(i === on) })));
const kinds = v => tabs('Kind', ['Anime', 'Manga'], v.manga ? 1 : 0, i => { v.manga = i === 1; refresh(); });

function item(r) {
  return h('article', { class: 'item' }, cover(r),
    h('div', { class: 'body' },
      h('h3', null, h('button', { type: 'button', class: 'open', onclick: () => detail(r.id) }, r.title)),
      h('p', { class: 'small' }, dots(r.amount, r.score && `score ${r.score}`)),
      h('p', { class: 'soft small' }, dots(page === 'library' && r.meta, r.note)),
      r.length ? progress(r) : null),
    r.more ? button('+1', () => plus(r), null, { 'aria-label': `One more of ${r.title}` }) : null);
}
function progress(r) {
  const bar = h('i');
  bar.style.width = `${Math.min(100, 100 * r.at / r.length)}%`;
  return h('div', { class: 'progress' }, bar);
}
async function plus(r) {
  const done = await change('plus', { id: r.id });
  if (done) toast(done.text, 'Undo', () => change('restore', { before: done.before }));
}

function home(next) {
  if (!info.connected) return connect();
  return [
    h('div', { class: 'head' },
      h('div', null, h('h1', null, 'Home'), h('p', { class: 'soft small', id: 'sync' }, syncing ? 'Syncing…' : info.sync)),
      button('Add a title', () => add(), 'primary')),
    h('section', null, h('h2', null, 'Continue'),
      info.current.length ? h('div', { class: 'grid' }, info.current.map(item))
        : h('p', { class: 'soft' }, 'Nothing in progress. Add something you\'re watching or reading.')),
    next?.length ? h('section', null,
      h('div', { class: 'title-row' }, h('h2', null, 'Sequels you haven\'t watched'), h('a', { class: 'button quiet', href: '#sequels' }, 'Show all')),
      h('div', { class: 'grid wide' }, next.map(sequel))) : null,
  ];
}
home.load = async now => now.connected ? (await ask('sequels', { manga: false })).out.slice(0, 4) : null;

function connect() {
  const here = location.origin + location.pathname;
  const id = CLIENT_ID || info.client;
  const field = h('input', { id: 'client', inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'Client ID', placeholder: 'Client ID', value: info.client || '' });
  const start = async () => {
    const r = await tryAsk('connect', { client: CLIENT_ID || field.value });
    if (!r) return;
    localStorage.setItem('login', Date.now());
    location.href = r.url;
  };
  return h('div', { class: 'box' },
    h('h1', null, id && info.user ? 'Log in to AniList again' : 'Connect AniList'),
    h('p', { class: 'soft' }, 'Your list comes from AniList, where the PC and phone apps keep it too. It is stored in this browser, and changes go straight to AniList.'),
    CLIENT_ID ? null : [
      h('ol', null,
        h('li', null, 'Open ', link('AniList\'s developer page', 'https://anilist.co/settings/developer', ''), ' and create a client with this redirect URL: ', h('code', null, here)),
        h('li', null, 'Copy the client\'s ID, which is a number, and enter it here.')),
      field],
    button('Connect', start, 'primary'));
}

function library(d) {
  const v = view.library;
  if (!info.connected) return connect();
  const set = (k, x) => { v[k] = x; refresh(); };
  return [
    h('div', { class: 'head' }, h('h1', null, 'Library'), button('Add a title', () => add(), 'primary')),
    h('div', { class: 'bar' }, kinds(v),
      h('input', { id: 'search', type: 'search', placeholder: 'Search your list', 'aria-label': 'Search your list', value: v.search, oninput: e => set('search', e.target.value) }),
      h('select', { 'aria-label': 'Sort by', onchange: e => set('sort', e.target.selectedIndex) },
        ['Recently updated', 'Title', 'Score', 'Closest to done'].map((n, i) => h('option', { selected: i === v.sort }, n)))),
    h('div', { class: 'bar' }, tabs('Status', d.tabs.map(t => `${t.name}  ${t.count}`), v.status, i => set('status', i))),
    d.rows.length ? h('div', { class: 'grid' }, d.rows.map(item)) : h('p', { class: 'soft' }, v.search ? 'Nothing on this list matches.' : 'Nothing here.'),
  ];
}
library.load = () => ask('rows', view.library);

function sequel(q) {
  const m = q.manga;
  return h('article', { class: 'item tall' }, cover(q),
    h('div', { class: 'body' },
      h('h3', null, q.listed ? h('button', { type: 'button', class: 'open', onclick: () => detail(q.id) }, q.title) : q.title),
      h('p', { class: 'small' }, q.note),
      h('p', { class: 'soft small' }, q.meta)),
    page === 'home' ? null : h('div', { class: 'actions' },
        q.listed ? null : button(m ? 'Plan to read' : 'Plan to watch', () => plan(q)),
        q.later ? null : button(m ? 'I\'ve read it' : 'I\'ve seen it', () => seen(q), 'quiet'),
        q.listed ? null : button('Not interested', () => dismiss(q), 'quiet'),
        link('AniList', site(q))));
}
async function plan(m) {
  if (await change('plan', { id: m.id })) toast(`${m.title}: added to Planning`, 'Undo', () => change('remove', { id: m.id }));
}
async function seen(q) {
  const r = await change('seen', { id: q.id });
  if (r) toast(r.text, 'Undo', () => r.before ? change('restore', { before: r.before }) : change('remove', { id: q.id }));
}
async function dismiss(m) {
  if (await change('dismiss', { id: m.id })) toast(`${m.title} won't be suggested again`, 'Undo', () => change('undismiss', { id: m.id }));
}

function sequels(d) {
  const v = view.sequels;
  if (!info.connected) return connect();
  const list = v.later ? d.later : d.out;
  const note = d.looking ? 'Still looking up sequels on AniList, so this list may not be complete yet.'
    : list.length ? '' : v.later ? 'No sequels announced to what you\'ve finished.' : 'You\'re up to date: there are no sequels left of what you\'ve finished.';
  return [
    h('div', { class: 'head' }, h('div', null, h('h1', null, 'Sequels'),
      h('p', { class: 'soft small' }, `What comes after the ${v.manga ? 'manga' : 'anime'} you've finished, best rated by you first.`))),
    h('div', { class: 'bar' }, kinds(v), tabs('Release', [`Out now  ${d.out.length}`, `Not out yet  ${d.later.length}`], v.later ? 1 : 0, i => { v.later = i === 1; refresh(); })),
    note ? h('p', { class: 'soft bar' }, note) : null,
    h('div', { class: 'grid wide' }, list.map(q => sequel({ ...q, later: v.later }))),
  ];
}
sequels.load = () => ask('sequels', { manga: view.sequels.manga });

function discover(d) {
  const v = view.discover;
  if (!info.connected) return connect();
  return [
    h('div', { class: 'head' }, h('h1', null, 'Discover'),
      button(info.reasons ? 'Hide reasons' : 'Show reasons', () => change('flag', { key: 'reasons', on: !info.reasons }), 'quiet')),
    h('div', { class: 'bar' }, kinds(v), tabs('Mode', ['Safe picks', 'Hidden gems', 'Mix'], v.mode, i => { v.mode = i; refresh(); })),
    d.note ? h('p', { class: 'soft bar' }, d.note) : null,
    h('div', { class: 'grid wide' }, d.picks.map(p => h('article', { class: 'item tall' }, cover(p),
      h('div', { class: 'body' },
        h('h3', null, p.title),
        h('p', { class: 'good' }, `${p.fit}% match`),
        h('p', { class: 'soft small' }, p.meta),
        info.reasons ? h('ul', { class: 'reasons' }, p.reasons.map(r => h('li', null, r))) : null,
        p.about ? h('p', { class: 'soft small about', onclick: e => e.currentTarget.classList.toggle('full') }, p.about) : null),
      h('div', { class: 'actions' },
          button(p.manga ? 'Plan to read' : 'Plan to watch', () => plan(p)),
          button('Not for me', () => dismiss(p), 'quiet'),
          link('AniList', site(p)))))),
  ];
}
discover.load = now => now.connected ? ask('picks', view.discover) : null;

function settings() {
  const toggle = (key, text) => h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: info[key], onchange: e => change('flag', { key, on: e.target.checked }) }), text);
  return [
    h('div', { class: 'head' }, h('h1', null, 'Settings')),
    h('div', { class: 'box' }, h('h2', null, 'AniList'),
      info.connected ? [
        h('p', { class: 'soft' }, `Connected as ${info.user}. `, h('span', { id: 'sync' }, syncing ? 'Syncing…' : info.sync)),
        h('div', { class: 'actions' }, button('Sync now', async () => { if (await tryAsk('sync')) toast('Synced with AniList.'); }), button('Disconnect', disconnect, 'quiet')),
      ] : [h('p', { class: 'soft' }, 'Not connected.'), h('a', { class: 'button', href: '#home' }, 'Connect')]),
    h('section', { class: 'box' }, h('h2', null, 'Recommendations'),
      toggle('reasons', 'Show why something is recommended'),
      toggle('adult', 'Include adult titles')),
    h('section', { class: 'box' }, h('h2', null, 'Automatic tracking'),
      h('p', { class: 'soft' }, 'A web page can\'t see what other apps and tabs play. The PC app, the Android app and the browser extension track for you, and what they add appears here after a sync.')),
  ];
}
function disconnect() {
  confirmBox('Disconnect AniList?', 'Your list is removed from this browser. It stays on AniList.', 'Disconnect', () => change('disconnect'));
}

// --- sheets ---

/** Opens a dialog that the Back button closes too. `closing` runs once, however it closes. */
function sheet(content, closing) {
  const d = h('dialog', { onclick: e => { if (e.target === d) d.close(); } }, content);
  document.body.append(d);
  history.pushState({ sheet: true }, '');
  // Going back from an earlier sheet can arrive late, when this one is already open.
  const back = () => { if (!history.state?.sheet) d.close(); };
  addEventListener('popstate', back);
  d.addEventListener('close', () => {
    removeEventListener('popstate', back);
    if (history.state?.sheet) history.back();
    d.remove();
    closing?.();
  }, { once: true });
  d.showModal();
  return d;
}
const closer = () => button('×', e => e.target.closest('dialog').close(), 'close quiet', { 'aria-label': 'Close' });

function confirmBox(title, text, yes, run) {
  // No history entry of its own: it is answered at once, sometimes on top of a sheet.
  const d = h('dialog', { onclose: () => d.remove() }, h('div', { class: 'sheet' }, h('h2', null, title), h('p', { class: 'soft' }, text),
    h('div', { class: 'actions' }, button(yes, () => { d.close(); run(); }, 'primary'), button('Cancel', () => d.close(), 'quiet'))));
  document.body.append(d);
  d.showModal();
}

async function detail(id) {
  let d = await tryAsk('detail', { id });
  if (!d) return;
  const body = h('div', { class: 'sheet' });
  let gone = false;
  let notes;
  const keepNotes = () => {
    if (!gone && notes && notes.value !== d.notes) {
      d.notes = notes.value;
      return tryAsk('set', { id, field: 'notes', value: notes.value });
    }
  };
  const set = async (field, value) => {
    await keepNotes();
    if (await tryAsk('set', { id, field, value }) === undefined) return;
    const now = await tryAsk('detail', { id });
    if (now) { d = now; draw(); }
    refresh();
  };
  const stepper = (name, field, value, length) => {
    const number = h('input', { type: 'number', min: 0, inputmode: 'numeric', id: `n-${field}`, value, onchange: () => set(field, Math.max(0, Math.round(Number(number.value) || 0))) });
    const by = n => set(field, Math.max(0, value + n));
    return h('div', { class: 'field' }, h('label', { for: `n-${field}` }, name), h('div', { class: 'stepper' },
      button('−', () => by(-1), null, { 'aria-label': `One less: ${name}`, disabled: value === 0 }), number,
      button('+', () => by(1), null, { 'aria-label': `One more: ${name}` }), length ? h('span', { class: 'soft' }, `of ${length}`) : null));
  };
  const draw = () => {
    const focus = body.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') || document.activeElement.textContent : null;
    const m = d.manga;
    const out = h('output', null, d.score_text);
    notes = h('textarea', { rows: 2, 'aria-label': 'Notes', placeholder: 'Notes', value: d.notes });
    body.replaceChildren(
      h('div', { class: 'top' }, cover(d), h('div', { class: 'body' }, h('h2', null, d.title), h('p', { class: 'soft small' }, d.meta), h('p', { class: 'soft small' }, d.dates)), closer()),
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Status' },
        [m ? 'Reading' : 'Watching', 'Planning', 'Completed', 'Dropped', 'Paused', m ? 'Rereading' : 'Rewatching']
          .map((n, i) => button(n, () => set('status', i), null, { 'aria-pressed': String(i === d.status) }))),
      ...(m ? [stepper('Volumes', 'volumes', d.volumes, d.volume_count), stepper('Chapters', 'progress', d.progress, d.length)] : [stepper('Episodes', 'progress', d.progress, d.length)]),
      stepper(m ? 'Rereads' : 'Rewatches', 'repeat', d.repeat),
      h('div', { class: 'field' }, h('label', { for: 'score' }, 'Score'), h('div', { class: 'score' },
        h('input', { type: 'range', id: 'score', min: 0, max: 100, value: d.score,
          oninput: async e => { out.textContent = (await ask('score', { raw: Number(e.target.value), format: d.format })).text; },
          onchange: async e => set('score', (await ask('score', { raw: Number(e.target.value), format: d.format })).raw) }), out)),
      notes,
      d.about ? h('p', { class: 'soft' }, d.about) : '',
      h('div', { class: 'actions' }, link('Open on AniList', site(d), 'button'),
        button('Remove from list', () => confirmBox('Remove from your list?', `This also removes ${d.title}, with its progress, score and notes, from AniList.`, 'Remove', async () => {
          gone = true;
          box.close();
          await change('remove', { id });
        }), 'quiet')));
    if (focus) [...body.querySelectorAll('button,input')].find(b => (b.getAttribute('aria-label') || b.textContent) === focus)?.focus();
  };
  draw();
  const box = sheet(body, async () => { await keepNotes(); refresh(); });
}

function add() {
  const name = h('input', { type: 'search', placeholder: 'Title', 'aria-label': 'Title', enterkeyhint: 'search' });
  const note = h('p', { class: 'soft', role: 'status' });
  const results = h('div', { class: 'results' });
  let mine = 0;
  const search = async e => {
    e.preventDefault();
    const text = name.value.trim();
    if (!text) return;
    const n = ++mine;
    note.textContent = 'Searching…';
    results.replaceChildren();
    try {
      const { found } = await ask('find', { text });
      if (n !== mine) return;
      note.textContent = found.length ? '' : 'AniList found nothing by that name.';
      results.replaceChildren(...found.map(result));
    } catch (err) {
      if (n === mine) note.textContent = err.message;
    }
  };
  const result = m => {
    const put = async () => {
      const r = await change('add', { id: m.id });
      if (!r) return;
      box.close();
      toast(`${m.title}: added to Planning`, 'Open', () => detail(m.id));
    };
    const kind = m.manga ? 'Manga' : 'Anime';
    return h('article', { class: 'item' }, cover(m), h('div', { class: 'body' }, h('h3', null, m.title),
      m.other ? h('p', { class: 'soft small' }, m.other) : null, h('p', { class: 'soft small' }, dots(m.meta.startsWith(kind) ? '' : kind, m.meta))),
      m.listed ? button('Open', () => { box.close(); setTimeout(() => detail(m.id)); }) : button('Add', put, 'primary', { 'aria-label': `Add ${m.title}` }));
  };
  const box = sheet(h('form', { class: 'sheet', onsubmit: search },
    h('div', { class: 'title-row' }, h('h2', null, 'Add a title'), closer()),
    h('div', { class: 'bar' }, name, h('button', { type: 'submit', class: 'primary' }, 'Search')), note, results));
  name.focus();
}

// --- start ---

/** AniList sends the browser back here with the login behind the #. */
function takeLogin() {
  const p = new URLSearchParams(location.hash.slice(1));
  const token = p.get('access_token');
  if (!token) return null;
  history.replaceState(null, '', location.pathname + location.search);
  // Only a login that was started here, so that a link from someone else can't switch the account.
  const at = Number(localStorage.getItem('login'));
  localStorage.removeItem('login');
  return Date.now() - at < 30 * 60000 ? token : null;
}

const login = takeLogin();

async function begin() {
  stopped = false;
  running = true;
  if (login) {
    main.replaceChildren(h('p', { class: 'soft' }, 'Logging in to AniList…'));
    const r = await tryAsk('login', { token: login });
    if (r) {
      toast(`Connected as ${r.user}.`);
      navigator.storage?.persist?.();
    }
  }
  shown = '';
  go();
  worker.postMessage({ op: 'refresh', args: { force: true } });
}

document.addEventListener('visibilitychange', () => worker.postMessage({ op: document.hidden ? 'leave' : 'refresh', args: {} }));
addEventListener('online', () => worker.postMessage({ op: 'refresh', args: { force: true } }));
setInterval(refresh, 60000);

drawNav();
worker.postMessage({ op: 'open', args: {} });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
