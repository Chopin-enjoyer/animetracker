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
/** How many, as a badge, so it can't be read as part of the name. */
const count = n => [' ', h('span', { class: 'count' }, n.toLocaleString('en'))];
const plusButton = r => {
  const b = button('+1', () => plus(r), 'plus', { 'aria-label': `One more of ${r.title}` });
  b.style.background = r.color; // Goes with the cover, and the engine keeps it light enough for the dark text.
  return b;
};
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
  seasonal: 'M12 21V11M12 11C12 6 8 4 4 4c0 5 3 7 8 7M12 14c0-4 3-6 8-6 0 4-3 6-8 6',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  discover: 'M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4z',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
};
const PAGES = { home: ['Home', home], library: ['Library', library], sequels: ['Sequels', sequels], seasonal: ['Seasonal', seasonal], calendar: ['Calendar', calendar], discover: ['Discover', discover], settings: ['Settings', settings] };
const view = {
  library: { manga: false, status: 1, sort: 0, search: '' },
  sequels: { manga: false, later: false },
  seasonal: { step: 0, sort: 0 },
  calendar: { step: 0, all: false },
  discover: { manga: false, mode: 2 },
};
let info = {}; // What the engine's "home" says: account, settings and what's in progress.
let running = false;
let syncing = false;
let page = 'home';
let ticket = 0;
let shown = '';
let fromTop = false; // The next drawing is of another page. Until it's there, the old one stays where it is.

// How this browser likes to see things.
const look = { covers: null, scale: 1, ...JSON.parse(localStorage.getItem('look') || '{}') };
const phone = matchMedia('(max-width: 760px)');
const wide = matchMedia('(min-width: 1200px)');
const covers = () => !phone.matches && look.covers !== false;
function setLook(k, v) {
  look[k] = v;
  localStorage.setItem('look', JSON.stringify(look));
  document.documentElement.style.setProperty('--scale', look.scale);
  refresh();
}
document.documentElement.style.setProperty('--scale', look.scale);
for (const q of [phone, wide]) q.addEventListener('change', () => refresh());
/** A shelf shows one full row, however many fit. */
function trim() {
  for (const s of document.querySelectorAll('.shelf')) {
    for (const e of s.children) e.hidden = false;
    const first = s.firstElementChild?.offsetTop;
    const past = [...s.children].filter(e => e.offsetTop > first);
    for (const e of past) e.hidden = true;
  }
}
/** Cards beside each other get lines of the same height, so that what follows a long title lines up with its neighbours. */
function level() {
  const rows = [];
  for (const g of document.querySelectorAll('.grid')) {
    const cards = [...g.children].map(c => ({ c, lines: c.querySelectorAll('h3, h3 ~ p') }));
    for (const { lines } of cards) for (const l of lines) l.style.minHeight = '';
    let top = null;
    for (const { c, lines } of cards) {
      if (c.offsetTop !== top) {
        top = c.offsetTop;
        rows.push([]);
      }
      lines.forEach((l, i) => (rows.at(-1)[i] ??= []).push([l, l.getBoundingClientRect().height]));
    }
  }
  for (const line of rows.flat()) {
    if (line.length < 2) continue;
    const most = Math.max(...line.map(x => x[1]));
    for (const [l] of line) l.style.minHeight = `${most}px`;
  }
}
const tidy = () => { trim(); level(); };
new ResizeObserver(tidy).observe(main);
document.fonts?.addEventListener('loadingdone', tidy);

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
    const key = JSON.stringify([page, page === 'discover' ? now.reasons : now, data, view[page], look, phone.matches, wide.matches]);
    const top = fromTop ? 0 : scrollY;
    fromTop = false;
    if (key === shown) return;
    shown = key;
    const typing = document.activeElement?.id === 'search' && $('search');
    const at = typing ? [typing.selectionStart, typing.selectionEnd] : null;
    main.replaceChildren(...[PAGES[page][1](data)].flat().filter(Boolean));
    tidy();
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
  fromTop = true;
  refresh();
}
history.scrollRestoration = 'manual'; // Going back, the browser would scroll before the page is drawn.
addEventListener('hashchange', () => { if (!stopped) go(); });

/** A row of choices, one of them on. */
const tabs = (label, names, on, pick) => h('div', { class: 'tabs', role: 'group', 'aria-label': label },
  names.map((n, i) => button(Array.isArray(n) ? [n[0], ...count(n[1])] : n, () => pick(i), null, { 'aria-pressed': String(i === on) })));
const kinds = v => tabs('Kind', ['Anime', 'Manga'], v.manga ? 1 : 0, i => { v.manga = i === 1; refresh(); });

function item(r) {
  return h('article', { class: 'item' }, cover(r),
    h('div', { class: 'body' },
      h('h3', null, h('button', { type: 'button', class: 'open', onclick: () => detail(r.id) }, r.title)),
      h('p', { class: 'small' }, dots(r.amount, r.score && `score ${r.score}`)),
      h('p', { class: 'soft small' }, dots(page === 'library' && r.meta, r.note)),
      progress(r)),
    r.more ? plusButton(r) : null);
}
/** Without a known length the bar stays away, but keeps its place. */
function progress(r) {
  if (!r.length) return h('div', { class: 'progress none' });
  const bar = h('i');
  bar.style.width = `${Math.min(100, 100 * r.at / r.length)}%`;
  return h('div', { class: 'progress' }, bar);
}
async function plus(r) {
  const done = await change('plus', { id: r.id });
  if (done) toast(done.text, 'Undo', () => change('restore', { before: done.before }));
}


/** The same title as a cover. */
function poster(r, below, action) {
  return h('article', { class: 'poster' },
    h('div', { class: 'art' }, cover(r), h('button', { type: 'button', class: 'open', 'aria-label': r.title, onclick: () => r.listed === false ? window.open(site(r), '_blank', 'noopener') : detail(r.id) }), ...[action].flat().filter(Boolean)),
    h('h3', null, r.title), below);
}
const mine = r => poster(r, [
  progress(r),
  h('p', { class: 'soft small' }, dots(r.amount, r.score && `score ${r.score}`)),
  h('p', { class: 'small' }, r.note),
], r.more ? plusButton(r) : null);
const shelf = (title, more, items) => items.length ? h('section', null,
  h('div', { class: 'title-row' }, h('h2', null, title), more), h('div', { class: 'posters shelf' }, items)) : null;
const nextUp = (list, title = 'Sequels you haven\'t watched') => shelf(title, h('a', { class: 'button quiet', href: '#sequels' }, 'Show all'),
  list.slice(0, 16).map(q => poster(q, [h('p', { class: 'soft small' }, q.note), h('p'), h('p')])));

// --- the list in numbers ---

const days = m => m < 60 * 48 ? `${Math.round(m / 60)} h` : `${(m / 1440).toLocaleString('en', { maximumFractionDigits: 1 })} days`;
function numbers(s, manga, title) {
  if (!s?.titles) return null;
  const count = n => n.toLocaleString('en');
  const tile = (name, value) => h('div', null, h('dt', null, name), h('dd', null, value));
  return h('div', { class: 'box' }, h('h2', null, title),
    h('dl', { class: 'tiles' },
      tile('finished', `${count(s.finished)} titles`),
      manga ? tile('chapters', count(s.units)) : tile('spent watching', days(s.minutes)),
      tile('of them this year', count(s.this_year)),
      manga ? tile('volumes', count(s.volumes)) : tile('to watch all of Planning', days(s.planned_minutes))),
    s.scored ? scores(s) : null,
    s.most.length ? bars(manga ? 'Genres you read most, in titles' : 'Genres you watch most, in titles', s.most.slice(0, 6).map(g => [g.name, g.count])) : null);
}
// From a low score to a high one. The numbers beside the bars say the same, so nothing depends on telling colors apart.
const SCORE = ['#e5484d', '#ea5a3f', '#ee6f33', '#ee8a2a', '#e8a427', '#d3b62f', '#a9bb3f', '#74ba55', '#3fb573', '#1faf92'];
// A genre has the same color in every chart, wherever it ranks.
const GENRE = {
  'Action': '#e76624', 'Fantasy': '#9887ef', 'Comedy': '#d28e05', 'Adventure': '#00a888', 'Drama': '#338ced', 'Supernatural': '#e24d8b',
  'Romance': '#eb6263', 'Sci-Fi': '#0aac23', 'Slice of Life': '#9cc65a', 'Mystery': '#6f7fe0', 'Psychological': '#c76be0', 'Horror': '#c23b3b',
  'Thriller': '#a9825a', 'Sports': '#36b5d8', 'Mecha': '#8296b0', 'Music': '#f090c0', 'Mahou Shoujo': '#d9a0f0', 'Ecchi': '#f2a08a',
};
function scores(s) {
  const top = Math.max(...s.scores);
  return h('figure', null, h('figcaption', null, `Your scores, ${s.mean}% on average`),
    h('div', { class: 'columns' }, s.scores.map((n, i) => {
      const bar = h('i');
      bar.style.height = `${80 * n / top}%`;
      bar.style.background = SCORE[i];
      return h('div', { title: `${n} scored ${i * 10 + 1} to ${i * 10 + 10}%` }, h('span', { class: 'plot' }, n || '', n ? bar : null), i + 1);
    })));
}
function bars(title, list, sign = '') {
  const top = Math.max(...list.map(x => x[1]));
  return h('figure', null, h('figcaption', null, title), h('div', { class: 'bars' }, list.flatMap(([name, n]) => {
    const bar = h('i');
    bar.style.width = `${100 * n / top}%`;
    bar.style.background = GENRE[name] || '';
    return [h('span', null, name), h('div', null, bar), h('b', null, `${sign}${n}`)];
  })));
}

// --- home ---

let turn = Math.floor(Math.random() * 1000); // Which planned title "Can't decide?" shows.
let picked = { at: 0, list: [] }; // Working out recommendations takes a moment, so home keeps them a while.
async function pickAgain() {
  if (Date.now() - picked.at < 10 * 60000) return;
  picked.at = Date.now();
  const { picks } = await ask('picks', { manga: false, mode: 2 });
  picked = { at: picks.length ? Date.now() : 0, list: picks.slice(0, 5) };
  if (page === 'home') refresh();
}

function lucky(d) {
  return h('div', { class: 'box' }, h('h2', null, 'Can\'t decide?'),
    h('div', { class: 'lucky' }, cover(d), h('div', { class: 'body' },
      h('h3', null, h('button', { type: 'button', class: 'open', onclick: () => detail(d.id) }, d.title)),
      h('p', { class: 'soft small' }, d.meta),
      h('p', { class: 'soft small clamp' }, d.about))),
    h('div', { class: 'actions' },
      button('Start watching', async () => { if (await change('set', { id: d.id, field: 'status', value: 0 })) toast(`${d.title}: now watching`, 'Undo', () => change('set', { id: d.id, field: 'status', value: 1 })); }),
      button('Another one', () => { turn++; refresh(); }, 'quiet')));
}

function hero(r, d) {
  return h('section', { class: 'hero' }, /^https:/.test(r.cover) ? h('img', { class: 'back', src: r.cover, alt: '' }) : null, cover(r),
    h('div', { class: 'body' },
      h('p', { class: 'soft' }, 'Pick up where you left off'),
      h('h2', null, h('button', { type: 'button', class: 'open', onclick: () => detail(r.id) }, r.title)),
      h('p', { class: 'soft' }, dots(r.amount, r.note)),
      r.length ? progress(r) : null,
      d?.about ? h('p', { class: 'soft clamp' }, d.about) : null,
      h('div', { class: 'actions' }, r.more ? plusButton(r) : null, button('Details', () => detail(r.id)))));
}

function home(d) {
  if (!info.connected) return connect();
  const list = info.current;
  const big = !phone.matches && list.length;
  return [
    h('div', { class: 'head' },
      h('div', null, h('h1', null, 'Home'), h('p', { class: 'soft small', id: 'sync' }, syncing ? 'Syncing…' : info.sync)),
      button('Add a title', () => add(), 'primary')),
    h('div', { class: 'split' },
      h('div', null,
        big ? hero(list[0], d.first) : null,
        h('section', null, h('h2', null, 'Continue'),
          !list.length ? h('p', { class: 'soft' }, 'Nothing in progress. Add something you\'re watching or reading.')
            : big ? (list.length > 1 ? h('div', { class: 'posters' }, list.slice(1).map(mine)) : h('p', { class: 'soft' }, 'Nothing else in progress.'))
              : h('div', { class: 'grid' }, list.map(item))),
        nextUp(d.next)),
      h('aside', { 'aria-label': 'Ideas and numbers' },
        soonest(d.week),
        d.lucky ? lucky(d.lucky) : null,
        d.picks.length ? h('div', { class: 'box' }, h('h2', null, 'Picked for you'),
          d.picks.map(p => h('div', { class: 'mini' }, cover(p), h('div', null, h('h3', null, p.title), h('p', { class: 'good' }, `${p.fit}% match`)))),
          h('a', { class: 'button', href: '#discover' }, 'See why')) : null,
        numbers(d.stats, false, 'Your anime in numbers'))),
  ];
}
home.load = async now => {
  if (!now.connected) return null;
  const [sequels, planned, stats] = await Promise.all([ask('sequels', { manga: false }), ask('rows', { manga: false, status: 2, sort: 1 }), ask('stats', { manga: false })]);
  const first = now.current[0] && !phone.matches ? await ask('detail', { id: now.current[0].id }) : null;
  const chosen = planned.rows.filter(r => r.note !== 'not out yet');
  const lucky = chosen.length ? await ask('detail', { id: chosen[turn % chosen.length].id }) : null;
  const week = await fetched('week', { from: midnight(0), to: midnight(7), mine: true });
  setTimeout(() => pickAgain().catch(() => {}), 300);
  return { next: sequels.out, stats, first, lucky, week: { ...week, aired: aired(week) }, picks: picked.list };
};

// --- what airs when ---

const downloads = new Map(); // By request: 'busy', or what went wrong.
/** Reads something the engine keeps a copy of, and has it downloaded when there is none or it's old. */
async function fetched(op, args) {
  const key = op + JSON.stringify(args);
  const d = await ask(op, args);
  if ((!d.at || d.stale) && !downloads.has(key)) {
    downloads.set(key, 'busy');
    ask(`load_${op}`, args).then(() => downloads.delete(key), e => {
      downloads.set(key, e.message);
      setTimeout(() => downloads.delete(key), 60000);
    }).then(refresh);
  }
  const state = downloads.get(key);
  return { ...d, busy: !d.at && state === 'busy', error: !d.at && state !== 'busy' ? state : undefined };
}
const again = () => { downloads.clear(); refresh(); };
const unread = (d, what) => d.error ? h('div', { class: 'box' }, h('p', null, d.error), button('Try again', again)) : h('p', { class: 'soft', role: 'status' }, what);

const midnight = (days, from = new Date()) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + days).getTime() / 1000;
const clock = at => new Date(at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dayName = (at, weekday = 'long') => at >= midnight(0) && at < midnight(1) ? 'Today' : at >= midnight(1) && at < midnight(2) ? 'Tomorrow'
  : new Date(at * 1000).toLocaleDateString('en-GB', { weekday });
const dayDate = at => new Date(at * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
/** Changes when an episode airs, so that the page is drawn again. */
const aired = d => d.episodes.filter(e => e.at * 1000 <= Date.now()).length;
const visit = r => r.listed ? detail(r.id) : window.open(site(r), '_blank', 'noopener');

function soonest(d) {
  const next = d.episodes.slice(d.aired, d.aired + 5);
  return next.length ? h('div', { class: 'box' }, h('h2', null, 'Airing soon'),
    next.map(e => h('div', { class: 'mini' }, cover(e), h('div', null,
      h('h3', null, h('button', { type: 'button', class: 'open', onclick: () => visit(e) }, e.title)),
      h('p', { class: 'small' }, `${dayName(e.at)}, ${clock(e.at)}`),
      h('p', { class: 'soft small' }, `Episode ${e.episode}${e.last ? ', the last one' : ''}`)))),
    h('a', { class: 'button', href: '#calendar' }, 'Open calendar')) : null;
}

const SEASONS = ['Winter', 'Spring', 'Summer', 'Fall'];
/** AniList starts winter in January. */
function seasonAt(step) {
  const now = new Date();
  const n = now.getFullYear() * 4 + Math.floor(now.getMonth() / 3) + step;
  return { name: `${SEASONS[n % 4]} ${Math.floor(n / 4)}`, season: SEASONS[n % 4].toUpperCase(), year: Math.floor(n / 4) };
}
function airs(m) {
  if (!m.next || m.next_at * 1000 < Date.now()) return '';
  const when = m.next_at < midnight(7) ? `${dayName(m.next_at, 'short')}, ${clock(m.next_at)}` : dayDate(m.next_at);
  return m.next === 1 ? `Starts ${when}` : `Episode ${m.next}: ${when}`;
}
const inSeason = m => poster(m, [
  h('p', { class: 'small' }, m.meta),
  h('p', { class: 'soft small' }, m.genres),
  h('p', { class: 'small' }, airs(m)),
], [
  m.listed ? h('span', { class: 'badge' }, m.status) : null,
  h('div', { class: 'corner' },
    m.listed ? null : button('Plan', () => plan(m), null, { 'aria-label': `Plan to watch ${m.title}` }),
    m.finishable ? button('Completed', () => seen(m), null, { 'aria-label': `Mark ${m.title} as completed` }) : null),
]);

function seasonal(d) {
  const v = view.seasonal;
  if (!info.connected) return connect();
  const sorts = [(a, b) => b.popularity - a.popularity, (a, b) => b.rating - a.rating, (a, b) => a.title.localeCompare(b.title)];
  const list = [...d.titles].sort(sorts[v.sort]);
  const group = (name, of) => of.length ? h('section', null, h('h2', null, name, count(of.length)), h('div', { class: 'posters' }, of.map(inSeason))) : null;
  const rest = list.filter(m => !m.listed);
  return [
    h('div', { class: 'head' }, h('div', null, h('h1', null, 'Seasonal'), h('p', { class: 'soft small' }, `Anime that start in ${seasonAt(v.step).name}.`))),
    h('div', { class: 'bar' }, tabs('Season', [-1, 0, 1].map(n => seasonAt(n).name), v.step + 1, i => { v.step = i - 1; refresh(); }),
      h('select', { 'aria-label': 'Sort by', onchange: e => { v.sort = e.target.selectedIndex; refresh(); } },
        ['Most popular', 'Highest rated', 'Title'].map((n, i) => h('option', { selected: i === v.sort }, n)))),
    !d.at ? unread(d, `Getting ${seasonAt(v.step).name} from AniList…`) : !list.length ? h('p', { class: 'soft' }, 'AniList has no anime for this season yet.') : null,
    group('On your list', list.filter(m => m.listed)),
    group('Series', rest.filter(m => m.series)),
    group('Films and specials', rest.filter(m => !m.series)),
  ];
}
seasonal.load = now => {
  if (!now.connected) return null;
  const { season, year } = seasonAt(view.seasonal.step);
  return fetched('season', { season, year });
};

/** Monday of the week that is `step` weeks from now. */
const monday = step => midnight(step * 7 - (new Date().getDay() + 6) % 7);
function calendar(d) {
  const v = view.calendar;
  if (!info.connected) return connect();
  const move = n => { v.step = n; refresh(); };
  const start = new Date(monday(v.step) * 1000);
  const days = [0, 1, 2, 3, 4, 5, 6].map(n => ({ from: midnight(n, start), to: midnight(n + 1, start) }));
  // Below each other, the days that are over come last.
  const over = wide.matches || v.step ? [] : days.filter(d => d.to <= midnight(0));
  const slot = e => h('article', { class: e.at * 1000 <= Date.now() ? 'slot past' : 'slot' }, h('time', { datetime: new Date(e.at * 1000).toISOString() }, clock(e.at)), cover(e),
    h('div', null, h('h3', null, h('button', { type: 'button', class: 'open', onclick: () => visit(e) }, e.title)),
      h('p', { class: 'soft small' }, `Episode ${e.episode}${e.last ? ', the last one' : ''}`),
      e.seen ? h('p', { class: 'good' }, 'Watched') : v.all && e.listed ? h('p', { class: 'mark' }, 'On your list') : null));
  return [
    h('div', { class: 'head' }, h('div', null, h('h1', null, 'Calendar'), h('p', { class: 'soft small' }, 'When new episodes air, in your own time. Streaming sites can be later.'))),
    h('div', { class: 'bar' }, tabs('Show', ['Your list', 'All anime'], v.all ? 1 : 0, i => { v.all = i === 1; refresh(); }),
      h('div', { class: 'week' },
        button('‹', () => move(v.step - 1), null, { 'aria-label': 'Week before' }),
        h('h2', null, `${dayDate(days[0].from)} – ${dayDate(days[6].from)}`),
        button('›', () => move(v.step + 1), null, { 'aria-label': 'Week after' })),
      v.step ? button('This week', () => move(0), 'quiet') : null),
    !d.at ? unread(d, 'Getting the week from AniList…')
      : !d.episodes.length ? h('p', { class: 'soft bar' }, v.all ? 'AniList knows of no episodes in this week.' : 'Nothing on your list airs in this week. “All anime” shows everything else.') : null,
    d.at ? h('div', { class: 'days' }, [...days.filter(d => !over.includes(d)), ...over].map(({ from, to }) => {
      const on = d.episodes.filter(e => e.at >= from && e.at < to);
      const today = from === midnight(0);
      return h('section', { class: dots('day', today && 'today', !on.length && 'empty').replaceAll('  ·  ', ' ') },
        from === over[0]?.from ? h('p', { class: 'soft earlier' }, 'Earlier this week') : null,
        h('h2', null, h('span', null, today ? 'Today' : new Date(from * 1000).toLocaleDateString('en-GB', { weekday: 'long' })), h('span', { class: 'date' }, dayDate(from))),
        on.length ? on.map(slot) : h('p', { class: 'soft small' }, 'Nothing'));
    })) : null,
  ];
}
calendar.load = async now => {
  if (!now.connected) return null;
  const v = view.calendar;
  const d = await fetched('week', { from: monday(v.step), to: monday(v.step + 1), mine: !v.all });
  return { ...d, aired: aired(d), today: midnight(0) };
};
setInterval(() => { if (!document.hidden && (page === 'calendar' || page === 'home')) refresh(); }, 60000);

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
        ['Recently updated', 'Title', 'Score', 'Closest to done'].map((n, i) => h('option', { selected: i === v.sort }, n))),
      phone.matches ? null : tabs('Show as', ['Covers', 'List'], covers() ? 0 : 1, i => setLook('covers', i === 0))),
    h('div', { class: 'bar' }, tabs('Status', d.tabs.map(t => [t.name, t.count]), v.status, i => set('status', i))),
    h('div', { class: 'split' },
      h('div', null,
        d.rows.length ? h('div', { class: covers() ? 'posters' : 'grid' }, d.rows.map(covers() ? mine : item)) : h('p', { class: 'soft' }, v.search ? 'Nothing on this list matches.' : 'Nothing here.'),
        // Short lists leave room for what could come next.
        d.planned ? shelf('Waiting in Planning', button('Show all', () => { fromTop = true; set('status', 2); }, 'quiet'), d.planned.map(mine)) : null,
        d.next ? nextUp(d.next, v.manga ? 'Sequels you haven\'t read' : undefined) : null),
      h('aside', { 'aria-label': 'Your list in numbers' }, numbers(d.stats, v.manga, v.manga ? 'Your manga in numbers' : 'Your anime in numbers'))),
  ];
}
library.load = async now => {
  if (!now.connected) return null;
  const v = view.library;
  const [d, stats] = await Promise.all([ask('rows', v), ask('stats', { manga: v.manga })]);
  const roomy = !phone.matches && !v.search && d.rows.length <= 24;
  const planned = roomy && v.status !== 2 && v.status !== 0 ? (await ask('rows', { manga: v.manga, status: 2, sort: 0 })).rows.slice(0, 16) : null;
  const next = roomy ? (await ask('sequels', { manga: v.manga })).out : null;
  return { ...d, stats, planned, next };
};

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
  picked.at = 0;
  if (await change('plan', { id: m.id })) toast(`${m.title}: added to Planning`, 'Undo', () => change('remove', { id: m.id }));
}
async function seen(q) {
  const r = await change('seen', { id: q.id });
  if (r) toast(r.text, 'Undo', () => r.before ? change('restore', { before: r.before }) : change('remove', { id: q.id }));
}
async function dismiss(m) {
  picked.at = 0;
  if (await change('dismiss', { id: m.id })) toast(`${m.title} won't be suggested again`, 'Undo', () => change('undismiss', { id: m.id }));
}

function sequels(d) {
  const v = view.sequels;
  if (!info.connected) return connect();
  const both = wide.matches; // Then what isn't out yet has a column of its own.
  const list = v.later && !both ? d.later : d.out;
  const later = q => sequel({ ...q, later: true });
  const note = d.looking ? 'Still looking up sequels on AniList, so this list may not be complete yet.'
    : list.length ? '' : v.later && !both ? 'No sequels announced to what you\'ve finished.' : 'You\'re up to date: there are no sequels left of what you\'ve finished.';
  const main = [
    h('h2', null, v.later && !both ? 'Not out yet' : 'Out now', count(list.length)),
    h('div', { class: 'grid wide' }, list.map(q => v.later && !both ? later(q) : sequel(q)))];
  return [
    h('div', { class: 'head' }, h('div', null, h('h1', null, 'Sequels'),
      h('p', { class: 'soft small' }, `What comes after the ${v.manga ? 'manga' : 'anime'} you've finished, best rated by you first.`))),
    h('div', { class: 'bar' }, kinds(v), both ? null
      : tabs('Release', [['Out now', d.out.length], ['Not out yet', d.later.length]], v.later ? 1 : 0, i => { v.later = i === 1; refresh(); })),
    note ? h('p', { class: 'soft bar' }, note) : null,
    both ? h('div', { class: 'split' }, h('div', null, main),
      h('aside', { 'aria-label': 'Not out yet' }, h('h2', null, 'Not out yet', count(d.later.length)),
        d.later.length ? d.later.map(later) : h('p', { class: 'soft' }, 'No sequels announced to what you\'ve finished.'))) : main,
  ].flat().filter(Boolean);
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
    h('div', { class: 'split' }, h('div', null, d.picks.length ? h('h2', null, 'Recommended for you', count(d.picks.length)) : null, h('div', { class: 'grid wide' }, d.picks.map(p => h('article', { class: 'item tall' }, cover(p),
      h('div', { class: 'body' },
        h('h3', null, p.title),
        h('p', { class: 'good' }, `${p.fit}% match`),
        h('p', { class: 'soft small' }, p.meta),
        info.reasons ? h('ul', { class: 'reasons' }, p.reasons.map(r => h('li', null, r))) : null,
        p.about ? h('p', { class: 'soft small about', onclick: e => e.currentTarget.classList.toggle('full') }, p.about) : null),
      h('div', { class: 'actions' },
          button(p.manga ? 'Plan to read' : 'Plan to watch', () => plan(p)),
          button('Not for me', () => dismiss(p), 'quiet'),
          link('AniList', site(p))))))),
    h('aside', { 'aria-label': 'Your taste' }, taste(d.stats, v.manga))),
  ];
}
function taste(s, manga) {
  if (!s.most.length) return null;
  const liked = s.best.map(g => [g.name, g.score - s.mean]).filter(g => g[1] > 0);
  return h('div', { class: 'box' }, h('h2', null, manga ? 'Your taste in manga' : 'Your taste in anime'),
    liked.length ? bars(`Points above your average of ${s.mean}%, by genre`, liked, '+') : null,
    bars(manga ? 'Genres you read most, in titles' : 'Genres you watch most, in titles', s.most.map(g => [g.name, g.count])));
}
discover.load = async now => {
  if (!now.connected) return null;
  const [d, stats] = await Promise.all([ask('picks', view.discover), ask('stats', { manga: view.discover.manga })]);
  return { ...d, stats };
};

function settings(d) {
  const toggle = (key, text) => h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: info[key], onchange: e => change('flag', { key, on: e.target.checked }) }), text);
  return [
    h('div', { class: 'head' }, h('h1', null, 'Settings')),
    h('div', { class: 'boxes' }, h('div', { class: 'box' }, h('h2', null, 'AniList'),
      info.connected ? [
        h('p', { class: 'soft' }, `Connected as ${info.user}. `, h('span', { id: 'sync' }, syncing ? 'Syncing…' : info.sync)),
        h('div', { class: 'actions' }, button('Sync now', async () => { if (await tryAsk('sync')) toast('Synced with AniList.'); }), button('Disconnect', disconnect, 'quiet')),
      ] : [h('p', { class: 'soft' }, 'Not connected.'), h('a', { class: 'button', href: '#home' }, 'Connect')]),
    h('section', { class: 'box' }, h('h2', null, 'Recommendations'),
      toggle('reasons', 'Show why something is recommended'),
      toggle('adult', 'Include adult titles')),
    h('section', { class: 'box' }, h('h2', null, 'Automatic tracking'),
      h('p', { class: 'soft' }, 'A web page can\'t see what other apps and tabs play. The PC app, the Android app and the browser extension track for you, and what they add appears here after a sync.')),
    h('section', { class: 'box' }, h('h2', null, 'Size'),
      h('p', { class: 'soft' }, 'The app grows with the window. This makes text and covers smaller or larger on top of that.'),
      tabs('Size', ['Smaller', 'Normal', 'Larger'], [.85, 1, 1.15].indexOf(look.scale), i => setLook('scale', [.85, 1, 1.15][i])))),
    d ? h('section', null, h('h2', null, 'Your list so far'), h('div', { class: 'boxes' }, numbers(d.anime, false, 'Anime'), numbers(d.manga, true, 'Manga'))) : null,
  ];
}
settings.load = async now => {
  if (!now.connected) return null;
  const [anime, manga] = await Promise.all([ask('stats', { manga: false }), ask('stats', { manga: true })]);
  return { anime, manga };
};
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
if ('serviceWorker' in navigator) {
  // The page opens from storage at once, and a newer version arrives behind it.
  if (navigator.serviceWorker.controller) {
    navigator.serviceWorker.addEventListener('controllerchange', function updated() {
      // An Undo that is on screen goes first.
      if ($('toast').hasChildNodes()) return setTimeout(updated, 1000);
      toast('AnimeTracker has been updated.', 'Reload', () => location.reload());
    });
  }
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
