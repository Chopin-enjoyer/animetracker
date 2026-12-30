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
/** A text that always takes `n` lines, however short or long it is, so that all cards are alike. The rest shows on hover. */
const line = (n, kind, text) => h('p', { class: `l${n} ${kind}`, title: text || null }, text);
const titled = (text, open, n = 2, tag = 'h3') => h(tag, { class: `l${n}`, title: text }, open ? h('button', { type: 'button', class: 'open', onclick: open }, text) : text);
const starred = r => dots(r.amount, r.score && `★ ${r.score}`);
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
  shelf: 'M4 20h16M6 20V6h4v14M10 8h4v12M15 8.5l3.5-1L21 19',
  taste: 'M12 20C5 15 4 11.5 4 9a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 2.5-1 6-8 11z',
  compare: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-4 2.5-6 6-6s6 2 6 6M15.5 4.3a3.5 3.5 0 0 1 0 6.4M17.5 14.5c2.3.7 3.5 2.6 3.5 5.5',
  rate: 'M12 4l2.5 5.2 5.7.8-4.1 4 1 5.7L12 17l-5.1 2.7 1-5.7-4.1-4 5.7-.8z',
  year: 'M5 20V11M10 20V4M15 20v-7M20 20V8',
  more: 'M5 7h14M5 12h14M5 17h14',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
};
const PAGES = { home: ['Home', home], library: ['Library', library], shelf: ['Shelf', shelfPage], sequels: ['Sequels', sequels], seasonal: ['Seasonal', seasonal], calendar: ['Calendar', calendar], discover: ['Discover', discover], taste: ['Your taste', makers], compare: ['Compare', compare], rate: ['Rate', rate], year: ['Your year', year], settings: ['Settings', settings], more: ['More', more] };
const BAR = ['home', 'library', 'sequels', 'calendar', 'more']; // What fits on a phone. The rest is under More.
const view = {
  library: { manga: false, status: 1, sort: 0, search: '' },
  sequels: { manga: false, later: false, grouped: false, reading: false, short: false, open: new Set() },
  shelf: { open: new Set() },
  taste: { manga: false },
  compare: { manga: false, name: localStorage.getItem('friend') || '' },
  rate: { manga: false, skipped: new Set(), last: null, done: 0 },
  year: { manga: false, year: null },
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
for (const q of [phone, wide]) q.addEventListener('change', () => { drawNav(); refresh(); });
/** A shelf shows one full row, however many fit. */
function trim() {
  for (const s of document.querySelectorAll('.shelf')) {
    for (const e of s.children) e.hidden = false;
    const first = s.firstElementChild?.offsetTop;
    const past = [...s.children].filter(e => e.offsetTop > first);
    for (const e of past) e.hidden = true;
  }
}
new ResizeObserver(trim).observe(main);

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
    ...Object.entries(PAGES).map(([id, [name]]) => h('a', {
      href: `#${id}`, class: id === 'more' ? 'narrow' : BAR.includes(id) ? null : 'roomy',
      'aria-current': id === page || (id === 'more' && phone.matches && !BAR.includes(page)) ? 'page' : null,
    }, icon(ICONS[id]), name)));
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
    trim();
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
      titled(r.title, () => detail(r.id)),
      line(1, 'small', starred(r)),
      line(1, 'soft small', dots(page === 'library' && r.meta, r.note)),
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
    titled(r.title), below);
}
const mine = r => poster(r, [
  progress(r),
  line(1, 'soft small', starred(r)),
  line(1, 'small', r.note),
], r.more ? plusButton(r) : null);
const shelf = (title, more, items) => items.length ? h('section', null,
  h('div', { class: 'title-row' }, h('h2', null, title), more), h('div', { class: 'posters shelf' }, items)) : null;
const nextUp = (list, title = 'Sequels you haven\'t watched') => shelf(title, h('a', { class: 'button quiet', href: '#sequels' }, 'Show all'),
  list.slice(0, 16).map(q => poster(q, line(2, 'soft small', q.note))));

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
      titled(d.title, () => detail(d.id)),
      line(2, 'soft small', d.meta),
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
        yearCard(d.year),
        rateCard(d.unrated),
        soonest(d.week),
        d.lucky ? lucky(d.lucky) : null,
        d.picks.length ? h('div', { class: 'box' }, h('h2', null, 'Picked for you'),
          d.picks.map(p => h('div', { class: 'mini' }, cover(p), h('div', null, titled(p.title, null, 1), h('p', { class: 'good' }, `${p.fit}% match`)))),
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
  const [unrated, year] = await Promise.all([ask('unrated', { manga: false }), ask('recap', { year: recapYear() })]);
  const week = await fetched('week', { from: midnight(0), to: midnight(7), mine: true });
  setTimeout(() => pickAgain().catch(() => {}), 300);
  return { next: sequels.out, stats, first, lucky, unrated: unrated.titles.length, year: { year: year.year, count: year.count }, week: { ...week, aired: aired(week) }, picks: picked.list };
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
      titled(e.title, () => visit(e), 1),
      line(1, 'small', `${dayName(e.at)}, ${clock(e.at)}`),
      line(1, 'soft small', `Episode ${e.episode}${e.last ? ' (last)' : ''}`)))),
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
  line(1, 'small', m.meta),
  line(1, 'soft small', m.genres),
  line(1, 'small', airs(m)),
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
    h('div', null, titled(e.title, () => visit(e)),
      line(1, 'soft small', `Episode ${e.episode}${e.last ? ' (last)' : ''}`),
      e.seen ? line(1, 'good', 'Watched') : line(1, 'mark', v.all && e.listed ? 'On your list' : '')));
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
      titled(q.title, q.listed ? () => detail(q.id) : null),
      line(2, 'small', q.note),
      line(2, 'soft small', q.meta)),
    page === 'home' ? null : h('div', { class: 'actions' },
        // Every button has its own place, also when a card goes without one.
        q.listed ? button('Planned', null, null, { disabled: true }) : button('Plan', () => plan(q), null, { 'aria-label': `Plan to ${m ? 'read' : 'watch'} ${q.title}` }),
        q.later ? null : button(m ? 'I\'ve read it' : 'I\'ve seen it', () => seen(q), 'quiet'),
        link('AniList', site(q)),
        q.listed ? null : button('Not interested', () => dismiss(q), 'quiet')));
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

const howSequels = v => tabs('Show as', v.manga ? ['Titles', 'Series'] : ['Titles', 'Series', 'Read on'], v.reading && !v.manga ? 2 : v.grouped ? 1 : 0, i => { v.reading = i === 2; v.grouped = i === 1; refresh(); });
/** `3 h 20 min`, or days from two days up. */
const span = m => m < 60 ? `${m} min` : m < 60 * 48 ? dots(`${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`) : days(m);
const PARTS = 4;
const MARKS = { done: '✓', dropped: '–', later: '…' };
function bySeries(d) {
  const v = view.sequels;
  const list = d.series.filter(s => s.left);
  if (v.short) list.sort((a, b) => (v.manga ? a.units - b.units : a.minutes - b.minutes));
  const total = list.reduce((n, s) => n + s.minutes, 0);
  const part = (i, n) => {
    const left = ['new', 'planned', 'current'].includes(i.state);
    const facts = dots(i.length > 1 && `${i.length} ${v.manga ? 'ch' : 'ep'}`, i.minutes && span(i.minutes), i.format, i.year, i.state === 'later' && 'not out yet', i.state === 'dropped' && 'dropped');
    const full = i.title;
    return h('li', { class: left ? null : 'over' }, h('span', { class: 'at' }, MARKS[i.state] || n + 1),
      h('div', null, h('h3', { class: 'l1', title: full }, h('button', { type: 'button', class: 'open', 'aria-label': full, onclick: () => visit(i) }, i.short)), line(1, 'soft small', facts)),
      left ? [i.state === 'new' ? button('Plan', () => plan(i), 'small', { 'aria-label': `Plan ${full}` })
        : button(i.state === 'current' ? 'Started' : 'Planned', null, 'small', { disabled: true }),
      button(v.manga ? 'Read' : 'Seen', () => seen(i), 'small quiet', { 'aria-label': `${v.manga ? 'I\'ve read' : 'I\'ve seen'} ${full}` })] : null);
  };
  /** All cards show as many parts: those around the first one that is left. The others are behind a button. */
  const parts = s => {
    const key = s.items[0].id, open = v.open.has(key), long = s.items.length > PARTS;
    const rows = long && !open ? PARTS - 1 : s.items.length;
    const first = s.items.findIndex(i => ['new', 'planned', 'current'].includes(i.state));
    const from = open ? 0 : Math.max(0, Math.min(first - 1, s.items.length - rows));
    return [h('ol', null, s.items.map(part).slice(from, from + rows)),
      long ? button(open ? 'Show fewer' : `Show all ${s.items.length} parts`, () => { open ? v.open.delete(key) : v.open.add(key); refresh(); }, 'small quiet all', { 'aria-expanded': String(open) }) : null];
  };
  return [
    h('div', { class: 'title-row' }, h('h2', null, 'Series to finish', count(list.length)),
      h('select', { 'aria-label': 'Sort by', onchange: e => { v.short = e.target.selectedIndex === 1; refresh(); } },
        ['Best rated first', v.manga ? 'Fewest chapters first' : 'Shortest first'].map((n, i) => h('option', { selected: i === (v.short ? 1 : 0) }, n)))),
    list.length ? null : h('p', { class: 'soft' }, 'You\'re up to date: no series has anything left.'),
    total && !v.manga ? h('p', { class: 'soft bar' }, `Finishing all of them takes ${days(total)}.`) : null,
    h('div', { class: 'series' }, list.map(s => h('article', { class: 'box' },
      h('div', { class: 'mini' }, cover(s), h('div', null, titled(s.title, null, 1, 'h2'),
        line(1, 'small', dots(`${s.left} left`, s.minutes ? `${span(s.minutes)}${s.unsure ? ' or more' : ''}` : s.units && `${s.units} chapters`)),
        line(1, 'soft small', `${s.done} of ${s.items.length} finished`))),
      parts(s)))),
  ].filter(Boolean);
}

function sequels(d) {
  const v = view.sequels;
  if (!info.connected) return connect();
  if (v.reading && !v.manga) return readOn(d, v);
  if (v.grouped) return [
    h('div', { class: 'head' }, h('div', null, h('h1', null, 'Sequels'), h('p', { class: 'soft small' }, `Every series you've started and not finished, in the order to ${v.manga ? 'read' : 'watch'} it.`))),
    h('div', { class: 'bar' }, kinds(v), howSequels(v)),
    d.looking ? h('p', { class: 'soft bar' }, 'Still looking up sequels on AniList, so this list may not be complete yet.') : null,
    ...bySeries(d),
  ];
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
    h('div', { class: 'bar' }, kinds(v), howSequels(v), both ? null
      : tabs('Release', [['Out now', d.out.length], ['Not out yet', d.later.length]], v.later ? 1 : 0, i => { v.later = i === 1; refresh(); })),
    note ? h('p', { class: 'soft bar' }, note) : null,
    both ? h('div', { class: 'split' }, h('div', null, main),
      h('aside', { 'aria-label': 'Not out yet' }, h('h2', null, 'Not out yet', count(d.later.length)),
        d.later.length ? d.later.map(later) : h('p', { class: 'soft' }, 'No sequels announced to what you\'ve finished.'))) : main,
  ].flat().filter(Boolean);
}
function readOn(d, v) {
  return [
    h('div', { class: 'head' }, h('div', null, h('h1', null, 'Sequels'), h('p', { class: 'soft small' }, 'Manga and novels behind the anime you\'ve finished, for more of the story. Your best rated anime first.'))),
    h('div', { class: 'bar' }, kinds(v), howSequels(v)),
    d.error ? h('div', { class: 'box' }, h('p', null, d.error), button('Try again', () => { gathering = ''; refresh(); }))
      : d.left ? h('p', { class: 'soft bar', role: 'status' }, `Still looking up ${d.left} titles on AniList.`) : null,
    d.titles.length ? h('h2', null, 'Read on after the anime', count(d.titles.length)) : d.left ? null : h('p', { class: 'soft bar' }, 'Nothing to read on. You know the books behind everything you\'ve finished, or the anime tells all of it.'),
    h('div', { class: 'grid wide' }, d.titles.map(t => h('article', { class: 'item tall' }, cover(t),
      h('div', { class: 'body' },
        titled(t.title, () => visit(t)),
        line(1, 'small', `After ${t.anime}`),
        line(1, 'small', dots(`You saw ${t.seen}`, t.score && `★ ${t.score}`)),
        line(1, 'good', t.length || 'Length unknown'),
        line(1, 'soft small', t.meta)),
      h('div', { class: 'actions' },
        t.listed ? button('Planned', null, null, { disabled: true }) : button('Plan', () => plan(t), null, { 'aria-label': `Plan to read ${t.title}` }),
        t.owned ? h('a', { class: 'button quiet', href: '#shelf' }, 'On your shelf') : button('Own it', () => ownFirst(t), 'quiet', { 'aria-label': `Put ${t.title} on the shelf` }),
        link('AniList', site(t)),
        t.listed ? null : button('Not interested', () => dismiss(t), 'quiet'))))),
    d.titles.length ? h('p', { class: 'soft small foot' }, 'AniList doesn\'t say at which volume an anime stops. Finished manga that are short enough to fit in the episodes you saw are left out.') : null,
  ];
}
async function ownFirst(m) {
  const r = await change('own', { id: m.id, volumes: [1], on: true });
  if (r) toast(`${m.title}: volume 1 is on your shelf`, 'Undo', () => r.before ? change('restore', { before: r.before }) : change('remove', { id: m.id }));
}
sequels.load = async now => {
  const v = view.sequels;
  if (!v.reading || v.manga) return listed();
  if (!now.connected) return { out: [], later: [], titles: [] };
  const d = await ask('reading');
  if (d.stale) gather('load_reading', {}, () => page === 'sequels');
  return { ...d, error: d.stale && gathering !== 'busy' ? gathering : '' };
};
const listed = async () => ({ ...await ask(view.sequels.grouped ? 'series' : 'sequels', { manga: view.sequels.manga }), open: [...view.sequels.open] });

function discover(d) {
  const v = view.discover;
  if (!info.connected) return connect();
  return [
    h('div', { class: 'head' }, h('h1', null, 'Discover'),
      button(info.reasons ? 'Hide reasons' : 'Show reasons', () => change('flag', { key: 'reasons', on: !info.reasons }), 'quiet')),
    h('div', { class: 'bar' }, kinds(v), tabs('Mode', ['Safe picks', 'Hidden gems', 'Mix'], v.mode, i => { v.mode = i; refresh(); })),
    d.note ? h('p', { class: 'soft bar' }, d.note) : null,
    h('div', { class: 'split' }, h('div', null, d.gems ? shelf('Hidden gems', button('Show all', () => { fromTop = true; v.mode = 1; refresh(); }, 'quiet'), d.gems.map(gem)) : null, d.picks.length ? h('h2', null, 'Recommended for you', count(d.picks.length)) : null, h('div', { class: 'grid wide' }, d.picks.map(p => h('article', { class: 'item tall' }, cover(p),
      h('div', { class: 'body' },
        titled(p.title),
        h('p', { class: 'good' }, `${p.fit}% match`),
        line(2, 'soft small', p.meta),
        info.reasons ? h('ul', { class: 'reasons', title: p.reasons.join('\n') }, p.reasons.map(r => h('li', null, r))) : null,
        h('p', { class: 'l3 soft small about', onclick: e => e.currentTarget.closest('article').classList.toggle('full') }, p.about)),
      h('div', { class: 'actions' },
          button('Plan', () => plan(p), null, { 'aria-label': `Plan to ${p.manga ? 'read' : 'watch'} ${p.title}` }),
          button('Not for me', () => dismiss(p), 'quiet'),
          link('AniList', site(p))))))),
    h('aside', { 'aria-label': 'Your taste' }, taste(d.stats, v.manga))),
  ];
}
/** Few people know it, and it fits. */
const gem = p => poster({ ...p, listed: false }, [
  line(1, 'good', `${p.fit}% match`),
  line(1, 'small', dots(p.rating && `${p.rating}% on AniList`)),
  line(1, 'soft small', `On ${p.users.toLocaleString('en')} lists`),
], h('div', { class: 'corner' }, button('Plan', () => plan(p), null, { 'aria-label': `Plan to ${p.manga ? 'read' : 'watch'} ${p.title}` })));
function taste(s, manga) {
  if (!s.most.length) return null;
  const liked = s.best.map(g => [g.name, g.score - s.mean]).filter(g => g[1] > 0);
  return h('div', { class: 'box' }, h('h2', null, manga ? 'Your taste in manga' : 'Your taste in anime'),
    liked.length ? bars(`Points above your average of ${s.mean}%, by genre`, liked, '+') : null,
    bars(manga ? 'Genres you read most, in titles' : 'Genres you watch most, in titles', s.most.map(g => [g.name, g.count])));
}
discover.load = async now => {
  if (!now.connected) return null;
  const { manga, mode } = view.discover;
  const [d, stats, rare] = await Promise.all([ask('picks', view.discover), ask('stats', { manga }), mode === 1 ? null : ask('picks', { manga, mode: 1 })]);
  const gems = rare && rare.picks.slice(0, 16);
  // What the row shows needn't be below it again.
  return { ...d, stats, gems, picks: gems ? d.picks.filter(p => !gems.some(g => g.id === p.id)) : d.picks };
};

// --- who makes what you like ---

const elsewhere = url => () => window.open(url, '_blank', 'noopener');
const face = (url, kind = '') => /^https:\/\/s4\.anilist\.co\//.test(url || '') && !/default\.(jpg|png)$/.test(url)
  ? h('img', { class: `face ${kind}`, src: url, alt: '', loading: 'lazy', decoding: 'async' }) : null;
let gathering = ''; // 'busy', or what went wrong.
/** Has the engine look things up, one request at a time, and draws the page again after each. */
async function gather(op, args, still) {
  if (gathering) return;
  gathering = 'busy';
  try {
    for (let steps = 0; steps < 60 && (await ask(op, args)).more; steps++) if (still()) await refresh();
    gathering = '';
  } catch (e) {
    gathering = e.message;
    setTimeout(() => { gathering = ''; }, 60000);
  }
  refresh();
}
const WORKS = 4;
function maker(p, group, manga) {
  const works = p.works;
  const label = works.length ? (manga ? 'Not read yet' : 'Not seen yet') : p.looked ? `You know ${group.key === 'studio' ? 'its' : 'their'} best-known work` : 'Looking for more…';
  return h('article', { class: 'box maker' },
    h('div', { class: 'mini' }, face(p.image, 'tall') || cover(p.best[0]), h('div', null, titled(p.name, elsewhere(p.site), 1),
      line(1, 'small', `★ ${p.average} on average`), line(1, 'soft small', `${p.titles} titles from ${p.series} series`))),
    line(2, 'soft small', `You liked ${p.best.map(b => `${b.title} (${b.score})`).join(', ')}`),
    line(1, 'small label', label),
    h('div', { class: 'works' }, Array.from({ length: WORKS }, (_, i) => works[i]).map(w => w ? h('div', null,
      h('button', { type: 'button', class: 'open', 'aria-label': w.title, onclick: () => visit(w) }, cover(w)),
      line(2, 'small', w.title),
      w.listed ? button('Planned', null, 'small', { disabled: true }) : button('Plan', () => plan(w), 'small', { 'aria-label': `Plan to ${manga ? 'read' : 'watch'} ${w.title}` })) : h('div'))));
}
function makers(d) {
  const v = view.taste;
  if (!info.connected) return connect();
  const groups = d.groups.filter(g => g.people.length);
  const what = v.manga ? 'manga' : 'anime';
  return [
    h('div', { class: 'head' }, h('div', null, h('h1', null, 'Your taste'), h('p', { class: 'soft small' }, `Who is behind the ${what} you rate highest, and what else they made.`))),
    h('div', { class: 'bar' }, kinds(v)),
    d.error ? h('div', { class: 'box' }, h('p', null, d.error), button('Try again', () => { gathering = ''; refresh(); }))
      : d.left ? h('p', { class: 'soft bar', role: 'status' }, `Looking up who made what: ${d.rated - d.left} of ${d.rated} titles so far.`)
      : !groups.length ? h('p', { class: 'soft bar' }, `Nobody stands out yet. It takes scores for at least two series by the same ${v.manga ? 'author' : 'studio, director or voice actor'}.`) : null,
    groups.map(g => h('section', null, h('h2', null, g.name), h('div', { class: 'makers' }, g.people.map(p => maker(p, g, v.manga))))),
    groups.length ? h('p', { class: 'soft small foot' }, `They are ranked by how far above your own average you score them, and in how many series. Those with nothing left for you come last. All seasons of a series count as one.${v.manga ? '' : ' Voice actors are the Japanese voices of main characters.'}`) : null,
  ].flat();
}
makers.load = async now => {
  if (!now.connected) return null;
  const { manga } = view.taste;
  const d = await ask('makers', { manga });
  if (d.stale) gather('load_makers', { manga }, () => page === 'taste');
  return { ...d, error: d.stale && gathering !== 'busy' ? gathering : '' };
};

// --- a friend ---

function pickFriend(name) {
  view.compare.name = name;
  if (name) localStorage.setItem('friend', name);
  else localStorage.removeItem('friend');
  fromTop = true;
  refresh();
}
function chooseFriend(d) {
  const name = h('input', { id: 'friend', placeholder: 'Name on AniList', 'aria-label': 'Name on AniList', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go' });
  const people = (title, list) => list.length ? h('section', null, h('h2', null, title), h('div', { class: 'friends' },
    list.map(f => h('button', { type: 'button', title: f.name, onclick: () => pickFriend(f.name) }, face(f.avatar) || h('span', { class: 'face' }), h('span', { class: 'l1' }, f.name))))) : null;
  return [
    h('form', { class: 'box', onsubmit: e => { e.preventDefault(); if (name.value.trim()) pickFriend(name.value.trim()); } },
      h('h2', null, 'Who do you want to compare with?'),
      h('p', { class: 'soft' }, 'Their profile on AniList has to be public. Nobody is told that you looked.'),
      h('div', { class: 'bar' }, name, h('button', { type: 'submit', class: 'primary' }, 'Compare'))),
    people('Compared before', d.recent), people('People you follow', d.following),
  ];
}
const SECTIONS = {
  together: (n, m) => [`${m ? 'Read' : 'Watch'} together`, 'Out now, new to both, and planned by at least one of you.'],
  theirs: (n, m) => [`Loved by ${n}, new to you`, 'Their highest scores first.'],
  loved: () => ['You both loved', 'Above the average of each of you.'],
  apart: () => ['Where you disagree', 'The biggest differences first.'],
  mine: (n, m) => [`Loved by you, new to ${n}`, 'Something to recommend.'],
};
const alike = n => n >= 80 ? 'You have nearly the same taste.' : n >= 65 ? 'Your tastes are close.' : n >= 50 ? 'You agree on some things.' : 'You like different things.';
function compare(d) {
  const v = view.compare;
  if (!info.connected) return connect();
  const f = d.friend;
  const intro = (title, text) => h('div', { class: 'head' }, h('div', null, h('h1', null, title), h('p', { class: 'soft small' }, text)), v.name ? button('Someone else', () => pickFriend('')) : null);
  if (!v.name) return [intro('Compare', 'How well your taste matches a friend\'s, and what you could watch together.'), chooseFriend(d.friends)].flat();
  if (!f.at) return [intro('Compare', `You and ${v.name}`), f.error ? h('div', { class: 'box' }, h('p', null, f.error), h('div', { class: 'actions' }, button('Try again', again), button('Someone else', () => pickFriend(''), 'quiet')))
    : h('p', { class: 'soft', role: 'status' }, `Getting the list of ${v.name} from AniList…`)];
  const tile = (name, value) => h('div', null, h('dt', null, name), h('dd', null, value));
  const what = v.manga ? 'manga' : 'anime';
  const meter = h('i');
  meter.style.width = `${f.match ?? 0}%`;
  const scoresOf = t => dots(t.you && `You ${t.you}`, t.them && `Them ${t.them}`);
  return [
    intro(`You and ${f.name}`, 'Compared by your scores on AniList.'),
    h('div', { class: 'bar' }, kinds(v)),
    h('div', { class: 'box versus' },
      h('div', { class: 'mini' }, face(f.avatar) || h('span', { class: 'face' }), h('div', null,
        h('h2', null, f.match == null ? 'No match yet' : `${f.match}% match`),
        h('p', { class: 'soft small' }, f.match == null ? `It takes ${f.enough} ${what} you both rated. You have ${f.rated}.` : `${alike(f.match)} Based on ${f.rated} ${what} you both rated; 50% is what strangers have.`))),
      h('div', { class: 'progress' }, meter),
      h('dl', { class: 'tiles facts' }, tile('finished by both', f.shared), tile('finished by you', f.you.finished), tile(`finished by them`, f.them.finished), tile('average, you and them', `${f.you.average} and ${f.them.average}`))),
    f.them.titles ? f.sections.filter(s => s.titles.length).map(s => {
      const [title, text] = SECTIONS[s.key](f.name, v.manga);
      const all = v.open === s.key;
      return h('section', null, h('div', { class: 'title-row' }, h('div', null, h('h2', null, title), h('p', { class: 'soft small' }, text)),
        button(all ? 'Show fewer' : 'Show all', () => { v.open = all ? '' : s.key; refresh(); }, 'quiet more', { 'aria-expanded': String(all), 'aria-label': `${all ? 'Show fewer' : 'Show all'}: ${title}` })),
      h('div', { class: all ? 'posters' : 'posters shelf' }, s.titles.map(t => poster(t, [line(1, 'small', s.key === 'together' ? t.note : scoresOf(t)), line(1, 'soft small', t.meta)],
        t.listed ? null : h('div', { class: 'corner' }, button('Plan', () => plan(t), null, { 'aria-label': `Plan to ${v.manga ? 'read' : 'watch'} ${t.title}` }))))));
    }) : h('p', { class: 'soft' }, `${f.name} has no ${what} on their list.`),
  ].flat();
}
compare.load = async now => {
  if (!now.connected) return null;
  const { name, manga } = view.compare;
  if (!name) return { friends: await fetched('friends', {}) };
  return { friend: await fetched('friend', { name, manga }) };
};

// --- quick rating ---

function rateCard(n) {
  return n ? h('div', { class: 'box' }, h('h2', null, 'Not rated yet', count(n)),
    h('p', { class: 'soft' }, 'Scores make your recommendations better. One tap for each title.'),
    h('a', { class: 'button', href: '#rate' }, 'Rate them')) : null;
}
const nextToRate = d => d.titles.find(t => !view.rate.skipped.has(t.id));
async function score(t, choice) {
  const v = view.rate;
  v.last = { ...t, text: choice.text };
  v.done++;
  if (!await change('set', { id: t.id, field: 'score', value: choice.raw, later: true })) { v.last = null; v.done--; refresh(); }
}
function skip(t) {
  view.rate.skipped.add(t.id);
  refresh();
}
function rate(d) {
  const v = view.rate;
  if (!info.connected) return connect();
  const t = nextToRate(d);
  const left = d.titles.filter(x => !v.skipped.has(x.id));
  const rated = d.finished - d.titles.length;
  const bar = h('i');
  bar.style.width = `${100 * rated / Math.max(1, d.finished)}%`;
  const last = v.last;
  return [
    h('div', { class: 'head' }, h('div', null, h('h1', null, 'Rate'), h('p', { class: 'soft small' }, `What you've finished and haven't given a score yet, the latest first.`))),
    h('div', { class: 'bar' }, kinds(v)),
    h('div', { class: 'rate' },
      h('div', null, h('p', { class: 'soft small' }, `${rated} of ${d.finished} rated`), h('div', { class: 'progress' }, bar)),
      t ? h('article', null, cover(t),
        h('div', { class: 'body' },
          h('h2', null, h('button', { type: 'button', class: 'open', onclick: () => detail(t.id) }, t.title)),
          h('p', { class: 'soft' }, dots(t.meta, t.on && `finished ${new Date(`${t.on}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`)),
          h('div', { class: 'scores', role: 'group', 'aria-label': `Score for ${t.title}` }, d.choices.map((c, i) => {
            const b = button(c.text, () => score(t, c));
            b.style.background = SCORE[Math.round(i * 9 / (d.choices.length - 1))];
            return b;
          })),
          h('div', { class: 'actions' }, button('Skip', () => skip(t), 'quiet'),
            phone.matches || d.choices.length !== 10 ? null : h('p', { class: 'soft small' }, 'Or use the keys 1 to 9, 0 for 10, and → to skip.'))))
        : h('div', { class: 'box' }, h('h2', null, d.titles.length ? 'That was all of them' : 'Everything has a score'),
          h('p', { class: 'soft' }, d.titles.length ? `You skipped ${d.titles.length}.` : 'Your recommendations now use all of it.'),
          d.titles.length ? button('Show the skipped ones', () => { v.skipped.clear(); refresh(); }) : h('a', { class: 'button', href: '#discover' }, 'See recommendations')),
      last ? h('div', { class: 'last', role: 'status' }, cover(last), h('p', null, `${last.title}: ${last.text}`),
        button('Undo', async () => { v.last = null; v.done--; v.skipped.delete(last.id); await change('set', { id: last.id, field: 'score', value: 0, later: true }); }, 'quiet')) : null,
      // The next covers, so that they are there at once.
      h('div', { hidden: true }, left.slice(1, 5).map(x => { const c = cover(x); c.loading = 'eager'; return c; }))),
  ];
}
rate.load = async now => now.connected ? { ...await ask('unrated', { manga: view.rate.manga }), last: view.rate.last?.id, skipped: view.rate.skipped.size } : null;
let scoring = false; // One key press, one title.
addEventListener('keydown', async e => {
  if (page !== 'rate' || e.ctrlKey || e.metaKey || e.altKey || e.repeat || scoring || document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
  const n = /^[0-9]$/.test(e.key) ? (Number(e.key) + 9) % 10 : -1;
  if (n < 0 && e.key !== 'ArrowRight') return;
  scoring = true;
  try {
    const d = await rate.load(info);
    const t = d && nextToRate(d);
    if (!t) return;
    if (n < 0) skip(t);
    else if (d.choices[n]) await score(t, d.choices[n]);
  } finally {
    scoring = false;
  }
});

// --- a year ---

/** In January, the year that just ended. */
const recapYear = () => new Date().getFullYear() - (new Date().getMonth() === 0 ? 1 : 0);
const yearCard = y => y.count > 2 && (new Date().getMonth() === 11 || new Date().getMonth() === 0) ? h('div', { class: 'box' }, h('h2', null, `Your ${y.year} in anime`),
  h('p', { class: 'soft' }, `${y.count} titles finished. See the year in numbers, with a picture to share.`),
  h('a', { class: 'button', href: '#year' }, 'Show my year')) : null;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function year(d) {
  const v = view.year;
  if (!info.connected) return connect();
  const what = v.manga ? 'manga' : 'anime';
  const tile = (name, value) => h('div', null, h('dt', null, name), h('dd', null, value));
  const top = Math.max(...d.months, 1);
  const best = d.best[0];
  const years = d.years.includes(d.year) ? d.years : [d.year, ...d.years];
  return [
    h('div', { class: 'head' }, h('div', null, h('h1', null, `Your ${d.year} in ${what}`), h('p', { class: 'soft small' }, `Counts what you finished in ${d.year}, by the finish date on your list.`))),
    h('div', { class: 'bar' }, kinds(v), h('select', { 'aria-label': 'Year', onchange: e => { v.year = years[e.target.selectedIndex]; refresh(); } },
      years.map(y => h('option', { selected: y === d.year }, String(y))))),
    !d.count ? h('p', { class: 'soft' }, `Nothing on your list has a finish date in ${d.year}.`) : h('div', { class: 'split' },
      h('div', null,
        best ? h('section', { class: 'hero' }, /^https:/.test(best.cover) ? h('img', { class: 'back', src: best.cover, alt: '' }) : null, cover(best), h('div', { class: 'body' },
          h('p', { class: 'soft' }, 'Your best find'), h('h2', null, h('button', { type: 'button', class: 'open', onclick: () => detail(best.id) }, best.title)), h('p', null, `You gave it ${best.score}`))) : null,
        h('section', null, h('div', { class: 'boxes' },
          h('div', { class: 'box' }, h('h2', null, 'In numbers'), h('dl', { class: 'tiles' },
            tile('finished', `${d.count} titles`), v.manga ? tile('chapters', d.units.toLocaleString('en')) : tile('of watching', span(d.minutes)),
            v.manga ? tile('volumes', d.volumes) : tile('episodes', d.units.toLocaleString('en')), tile('average score', d.mean ? `${d.mean}%` : '–')),
            d.longest ? line(2, 'soft small', `Longest: ${d.longest.title}, ${v.manga ? `${d.longest.length} chapters` : span(d.longest.minutes)}`) : null),
          h('div', { class: 'box' }, h('h2', null, 'Through the year'), h('div', { class: 'columns twelve' }, d.months.map((n, i) => {
            const bar = h('i');
            bar.style.height = `${80 * n / top}%`;
            bar.style.background = '#338ced';
            return h('div', { title: `${n} in ${MONTHS[i]}` }, h('span', { class: 'plot' }, n || '', n ? bar : null), MONTHS[i][0]);
          })), d.genres.length ? bars('Top genres, in titles', d.genres.map(g => [g.name, g.count])) : null))),
        h('section', null, h('h2', null, 'Everything you finished', count(d.count)), h('div', { class: 'posters' }, d.titles.map(t => poster(t, 
          line(1, 'soft small', dots(new Date(`${t.on}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), t.score && `★ ${t.score}`))))))),
      h('aside', { 'aria-label': 'Picture to share' }, sharePicture(d, what))),
  ];
}
year.load = async now => now.connected ? ask('recap', { manga: view.year.manga, year: view.year.year || recapYear() }) : null;

function sharePicture(d, what) {
  const canvas = h('canvas', { width: 1080, height: 1350, role: 'img', 'aria-label': `Your ${d.year} in ${what} as a picture` });
  const ready = drawYear(canvas, d, what).catch(e => { console.warn(e); });
  const file = async () => {
    await ready;
    const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
    if (!blob) throw new Error('This browser can\'t make the picture.');
    return new File([blob], `my-${d.year}-in-${what}.png`, { type: 'image/png' });
  };
  const run = work => async () => { try { await work(await file()); } catch (e) { if (e.name !== 'AbortError') toast(e.message); } };
  const sharing = phone.matches && navigator.canShare?.({ files: [new File([''], 'a.png', { type: 'image/png' })] });
  return h('div', { class: 'box' }, h('h2', null, 'Picture to share'), canvas, h('div', { class: 'actions' },
    sharing ? button('Share', run(f => navigator.share({ files: [f] })), 'primary') : null,
    button('Save picture', run(f => {
      const a = h('a', { href: URL.createObjectURL(f), download: f.name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }), sharing ? null : 'primary'),
    !sharing && navigator.clipboard?.write && window.ClipboardItem ? button('Copy', run(async f => {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': f })]);
      toast('Picture copied.');
    })) : null));
}
async function drawYear(canvas, d, what) {
  const c = canvas.getContext('2d');
  const font = (size, weight = 400) => { c.font = `${weight} ${size}px "Segoe UI", system-ui, sans-serif`; };
  const W = 1080, H = 1350, M = 64;
  const text = (s, x, y, size, weight, color = '#eceef2', align = 'left') => { font(size, weight); c.fillStyle = color; c.textAlign = align; c.fillText(s, x, y); };
  /** Cuts a title into at most `most` lines. */
  const wrap = (s, width, most) => {
    const lines = [''];
    for (const word of s.split(' ')) {
      const longer = `${lines.at(-1)} ${word}`.trim();
      if (!lines.at(-1) || c.measureText(longer).width <= width) lines[lines.length - 1] = longer;
      else lines.push(word);
    }
    const kept = lines.slice(0, most).map(l => { while (c.measureText(l).width > width) l = `${l.slice(0, -2)}…`; return l; });
    if (lines.length > most) {
      let l = kept[most - 1];
      while (l && c.measureText(`${l}…`).width > width) l = l.slice(0, -1);
      kept[most - 1] = `${l.trimEnd()}…`;
    }
    return kept;
  };
  // Loaded in a way that lets the picture be saved. Where that fails, the title takes the place of its cover.
  const load = async t => {
    if (!/^https:\/\/s4\.anilist\.co\//.test(t.cover || '')) return null;
    const r = await fetch(t.cover, { mode: 'cors', credentials: 'omit', signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (!r?.ok || r.type === 'opaque') return null;
    return createImageBitmap(await r.blob()).catch(() => null);
  };
  const shown = [...d.best, ...d.titles.filter(t => !d.best.some(b => b.id === t.id))].slice(0, 7);
  const art = await Promise.all(shown.map(load));
  const draw = (i, x, y, w) => {
    const t = shown[i], hh = w * 32 / 23;
    c.save();
    c.beginPath();
    c.roundRect(x, y, w, hh, w * .06);
    c.clip();
    if (art[i]) {
      const s = Math.max(w / art[i].width, hh / art[i].height);
      c.drawImage(art[i], x + (w - art[i].width * s) / 2, y + (hh - art[i].height * s) / 2, art[i].width * s, art[i].height * s);
    } else {
      c.fillStyle = t.color;
      c.fillRect(x, y, w, hh);
      const size = Math.max(17, w * .1);
      font(size, 700);
      wrap(t.title, w * .84, 5).forEach((l, n) => text(l, x + w * .08, y + w * .2 + n * size * 1.2, size, 700, '#15171c'));
    }
    c.restore();
  };
  c.fillStyle = '#15171c';
  c.fillRect(0, 0, W, H);
  c.fillStyle = '#f0643a';
  c.fillRect(0, 0, W, 12);
  text(`My ${d.year} in ${what}`, M, 128, 72, 700);
  const facts = [[d.count, d.count === 1 ? 'title' : 'titles'], what === 'anime' ? [Math.round(d.minutes / 60).toLocaleString('en'), 'hours'] : [d.volumes.toLocaleString('en'), 'volumes'],
    [d.units.toLocaleString('en'), what === 'anime' ? 'episodes' : 'chapters'], ...(d.mean ? [[`${d.mean}%`, 'average score']] : [])];
  facts.forEach(([n, name], i) => {
    const x = M + i * (W - 2 * M) / facts.length;
    text(String(n), x, 232, 64, 700, SCORE[[3, 5, 7, 9][i]]);
    text(name, x, 272, 28, 400, '#a4abb8');
  });
  draw(0, M, 320, 330);
  const x = 440, wide = W - M - x;
  text(d.best.length ? 'Best find' : 'First of the year', x, 352, 28, 400, '#a4abb8');
  font(46, 700);
  const name = wrap(shown[0].title, wide, 2);
  name.forEach((l, i) => text(l, x, 404 + i * 54, 46, 700));
  if (shown[0].score) text(`I gave it ${shown[0].score}`, x, 404 + name.length * 54, 32, 400);
  text('Top genres', x, 575, 28, 400, '#a4abb8');
  const most = d.genres[0]?.count || 1;
  d.genres.slice(0, 4).forEach((g, i) => {
    const y = 616 + i * 42;
    text(g.name, x, y, 28, 600);
    c.fillStyle = GENRE[g.name] || '#f0643a';
    c.beginPath();
    c.roundRect(x + 200, y - 20, (wide - 260) * g.count / most, 20, 5);
    c.fill();
    text(String(g.count), W - M, y, 28, 400, '#a4abb8', 'right');
  });
  const small = (W - 2 * M - 5 * 20) / 6;
  shown.slice(1).forEach((_, i) => draw(i + 1, M + i * (small + 20), 836, small));
  text('Finished each month', M, 1108, 28, 400, '#a4abb8');
  const top = Math.max(...d.months, 1), step = (W - 2 * M) / 12;
  d.months.forEach((n, i) => {
    const hh = 110 * n / top, mid = M + (i + .5) * step;
    c.fillStyle = '#338ced';
    if (n) { c.beginPath(); c.roundRect(mid - step * .36, 1272 - hh, step * .72, hh, [6, 6, 0, 0]); c.fill(); text(String(n), mid, 1262 - hh, 22, 600, '#eceef2', 'center'); }
    text(MONTHS[i], mid, 1306, 22, 400, '#a4abb8', 'center');
  });
}

// --- the shelf ---

const NUMBERS = 14;
function shelfPage(d) {
  if (!info.connected) return connect();
  const have = d.series.filter(s => s.owned.length), maybe = d.series.filter(s => !s.owned.length);
  const own = (s, volumes, on) => change('own', { id: s.id, volumes, on });
  const card = s => {
    const last = s.owned.at(-1) || 0;
    // One more than there is, so that the next one can be put on the shelf.
    const all = Array.from({ length: Math.max(s.total, last, s.read) + (s.total ? 0 : 1) }, (_, i) => i + 1);
    const got = new Set(s.owned);
    // Two rows of numbers on every card: the latest ones. The others are behind a button.
    const open = view.shelf.open.has(s.id), long = all.length > NUMBERS;
    const shown = long && !open ? all.slice(1 - NUMBERS) : all;
    return h('article', { class: 'box own' }, h('div', { class: 'mini' }, cover(s), h('div', null,
      titled(s.title, () => detail(s.id), 1, 'h2'),
      line(1, 'small', s.total ? `${got.size} of ${s.total} volumes` : `${got.size} ${got.size === 1 ? 'volume' : 'volumes'}`),
      line(1, s.missing ? 'mark' : 'good', s.missing ? `Missing ${s.missing_text}` : s.total ? 'Complete' : 'No gaps'),
      line(1, 'soft small', dots(s.running && 'still running', s.read && `read up to ${s.read}`)))),
    h('div', { class: 'volumes', role: 'group', 'aria-label': `Volumes of ${s.title}` },
      long ? button(open ? 'Less' : 'All', () => { open ? view.shelf.open.delete(s.id) : view.shelf.open.add(s.id); refresh(); }, 'all', { 'aria-expanded': String(open), 'aria-label': `${open ? 'Fewer' : 'All'} volumes of ${s.title}` }) : null,
      shown.map(n => button(String(n), () => own(s, [n], !got.has(n)), n <= s.read ? 'read' : null,
      { 'aria-pressed': String(got.has(n)), 'aria-label': `Volume ${n}`, title: dots(got.has(n) ? 'On your shelf' : 'Not on your shelf', n <= s.read && 'read') }))));
  };
  return [
    h('div', { class: 'head' }, h('div', null, h('h1', null, 'Shelf'), h('p', { class: 'soft small' }, 'The manga volumes you own. Tap a number to put it on the shelf or take it off, or tap the title to type a range.')),
      button('Add a manga', () => add(true), 'primary')),
    have.length ? h('dl', { class: 'tiles facts' }, [['volumes', d.volumes], ['series', have.length], ['missing', d.missing], ['not read yet', d.unread]].map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v.toLocaleString('en'))))) : null,
    have.length ? h('section', null, h('h2', null, 'On your shelf', count(have.length)), h('div', { class: 'series' }, have.map(card))) : null,
    maybe.length ? h('section', null, h('h2', null, 'Read by volume', count(maybe.length)), h('p', { class: 'soft bar' }, 'You\'ve read these by volume. Put them on the shelf if you own them.'),
      h('div', { class: 'grid' }, maybe.map(s => h('article', { class: 'item' }, cover(s), h('div', { class: 'body' }, titled(s.title, () => detail(s.id)), line(1, 'soft small', s.read === 1 ? 'Volume 1' : `Volumes 1 to ${s.read}`)),
        button('I own these', async () => { const r = await own(s, Array.from({ length: s.read }, (_, i) => i + 1), true); if (r) toast(`${s.title}: on your shelf`, 'Undo', () => change('restore', { before: r.before })); }, null, { 'aria-label': `I own the volumes of ${s.title}` }))))) : null,
    !d.series.length ? h('p', { class: 'soft' }, 'Nothing here yet. Manga you read by volume shows up here, so that you can mark what you own.') : null,
    h('p', { class: 'soft small foot' }, 'AniList has no place for this, so it is kept as a line in the notes of each manga, such as “Owned volumes: 1-5, 7”. People who can see your list there can see that line. While a series runs, only gaps count as missing, because AniList doesn\'t say how many volumes are out.'),
  ];
}
shelfPage.load = async now => now.connected ? { ...await ask('shelf'), open: [...view.shelf.open] } : null;

function more() {
  return [h('div', { class: 'head' }, h('h1', null, 'More')), h('nav', { class: 'list', 'aria-label': 'More pages' },
    Object.entries(PAGES).filter(([id]) => !BAR.includes(id)).map(([id, [name]]) => h('a', { href: `#${id}` }, icon(ICONS[id]), name)))];
}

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
      m ? h('div', { class: 'field' }, h('label', { for: 'owned' }, 'Owned'), h('input', { id: 'owned', placeholder: 'Volumes, like 1-5, 7', autocomplete: 'off', value: d.owned, onchange: e => set('owned', e.target.value) })) : '',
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

/** `shelf`: only manga, and what is picked goes on the shelf. */
function add(shelf) {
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
      const { found } = await ask('find', shelf ? { text, manga: true } : { text });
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
    const own = async () => { box.close(); await ownFirst(m); };
    const kind = m.manga ? 'Manga' : 'Anime';
    return h('article', { class: 'item' }, cover(m), h('div', { class: 'body' }, titled(m.title),
      line(1, 'soft small', m.other), line(1, 'soft small', dots(m.meta.startsWith(kind) ? '' : kind, m.meta))),
      shelf ? button('Put on shelf', own, 'primary', { 'aria-label': `Put ${m.title} on the shelf` }) : m.listed ? button('Open', () => { box.close(); setTimeout(() => detail(m.id)); }) : button('Add', put, 'primary', { 'aria-label': `Add ${m.title}` }));
  };
  const box = sheet(h('form', { class: 'sheet', onsubmit: search },
    h('div', { class: 'title-row' }, h('h2', null, shelf ? 'Add a manga to your shelf' : 'Add a title'), closer()),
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
