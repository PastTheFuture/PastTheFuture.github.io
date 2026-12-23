// Reads GamesList.csv and builds the page from it.
// To change games, ratings, descriptions or pictures, edit the CSV, not this file.

const DATA_FILE = 'GamesList.csv';

// The Google Form for friends' ratings. The game's name is added to the end of this link.
// Leave it as '' to remove the "Rate this game" buttons.
const RATING_FORM = 'https://docs.google.com/forms/d/e/1FAIpQLSeLsn1AN7_nCGW33-fPiPUE3ib3n0eTv70Pe8YzjeI0ZPN2SA/viewform?usp=pp_url&entry.596084664=';

const $ = (id) => document.getElementById(id);
const state = { games: [], columns: [], tags: new Set(), sort: 'name', dir: 1, open: new Set() };

// The averages tab of the votes spreadsheet, published to the web as CSV (see README.md).
// It fills in the Group Rating column. Leave it as '' to remove that column.
const VOTES_SHEET = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQAGINaZXNIBrKqEqINr2BJG8ur-F0ZpaVPy-um-JbHun46tMHx3k5-aHA6qCdR-b8vZbvDTfXTMl4L/pub?gid=1493640748&single=true&output=csv';

/* ---------- Reading the spreadsheet ---------- */

function decode(buffer) {
  // Excel's plain "CSV" option doesn't save as UTF-8, so fall back if needed.
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
  catch { return new TextDecoder('windows-1252').decode(buffer); }
}

function parseCSV(text) {
  const firstLine = text.split(/\r?\n/, 1)[0];
  const delimiter = [',', ';', '\t'].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const headers = (rows.shift() || []).map((h) => h.trim());
  const records = rows
    .filter((r) => r.some((v) => v.trim()))
    .map((r) => Object.fromEntries(headers.map((h, i) => [h, (r[i] || '').trim()])));
  return { headers, records };
}

const BLANK = new Set(['', '-', '–', '—', '?']);
const clean = (v) => (BLANK.has((v || '').trim()) ? '' : v.trim());

function number(v) {
  const n = parseFloat(clean(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

// "15min", "1hr" and "30min-1hr" become a { low, high } range in minutes.
function minutes(v) {
  const parts = [...clean(v).matchAll(/(\d+(?:\.\d+)?)\s*(h)?/gi)].map((m) => m[1] * (m[2] ? 60 : 1));
  return parts.length ? { low: Math.min(...parts), high: Math.max(...parts) } : null;
}

const ROMAN = { I: 1, V: 5, X: 10, L: 50 };
function packOrder(pack) {
  if (!/^[IVXL]+$/.test(pack)) return 1000;
  return [...pack].reduce((sum, c, i) => sum + (ROMAN[c] < (ROMAN[pack[i + 1]] || 0) ? -ROMAN[c] : ROMAN[c]), 0);
}

function safeUrl(v) {
  try { const u = new URL(clean(v)); return /^https?:$/.test(u.protocol) ? u.href : ''; }
  catch { return ''; }
}

const isJackboxLink = (url) => /jackboxgames\.com/.test(url);

function pictures(row, steam) {
  const list = (row['Images'] || '').split(/[|\n]/).map(clean).filter(Boolean)
    .map((p) => (/^[a-z][a-z0-9+.-]*:/i.test(p) ? safeUrl(p) : p.includes('/') ? p : 'images/' + p))
    .filter(Boolean);
  if (list.length) return list;
  // No pictures listed: use the game's Steam banner if there is one.
  const app = steam.match(/store\.steampowered\.com\/app\/(\d+)/);
  return app ? [`https://cdn.akamai.steamstatic.com/steam/apps/${app[1]}/header.jpg`] : [];
}

function toGame(row, id, ratingNames, spelling) {
  const tags = clean(row['Tags']).split(',').map((t) => t.trim()).filter(Boolean).map((t) => {
    const key = t.toLowerCase(); // "Fill-In-The-Blank" and "Fill-in-the-blank" are the same tag
    if (!spelling.has(key)) spelling.set(key, t);
    return key;
  });
  const steam = safeUrl(row['Steam Store']);
  const max = clean(row['Max Players']);
  return {
    id,
    name: row['Name'] || 'Untitled', // unique, and what the rating form sends
    game: clean(row['Game']) || row['Name'] || 'Untitled', // shared by versions of the same game
    owned: /^(true|yes|y|1|x)$/i.test(row['Owned'] || ''),
    tags: [...new Set(tags)],
    store: safeUrl(row['Store Page']),
    steam,
    min: number(row['Min Players']),
    max: /\+$/.test(max) ? Infinity : number(max),
    minText: clean(row['Min Players']),
    maxText: max,
    time: minutes(row['Est. Duration']),
    timeText: clean(row['Est. Duration']),
    ratings: Object.fromEntries(ratingNames.map((r) => [r, number(row[r])])),
    votes: 0, // these four are filled in by loadVotes
    versions: 1,
    good: 0,
    bad: 0,
    source: clean(row['Rating Source']),
    pack: clean(row['Pack (Jackbox)']),
    comments: clean(row['Personal Comments']),
    description: clean(row['Description']),
    images: pictures(row, steam),
  };
}

/* ---------- Small helpers ---------- */

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== ''));
  return node;
}

const link = (href, text) => el('a', { href, textContent: text, target: '_blank', rel: 'noopener noreferrer' });

// Turns <a href="https://...">text</a> and plain web addresses into links.
// Any other HTML is shown as ordinary text.
function withLinks(text) {
  const parts = [];
  let at = 0;
  for (const m of text.matchAll(/<a\s[^>]*?href\s*=\s*["']?([^"'\s>]+)[^>]*>(.*?)<\/a>|https?:\/\/[^\s<>"]*[^\s<>".,;:!?)']/gi)) {
    const href = safeUrl(m[1] || m[0]);
    if (!href) continue;
    parts.push(text.slice(at, m.index), link(href, m[2] || m[1] || m[0]));
    at = m.index + m[0].length;
  }
  return [...parts, text.slice(at)];
}

function playersText(g) {
  if (!g.minText && !g.maxText) return '';
  if (g.minText === g.maxText) return g.minText;
  return `${g.minText || '?'}–${g.maxText || '?'}`;
}

/* ---------- Columns and sorting ---------- */

function buildColumns(ratingNames) {
  state.columns = [
    { key: 'name', label: 'Game', dir: 1, value: (g) => g.name.toLowerCase() },
    { key: 'tags', label: 'Tags', dir: 1, value: (g) => g.tags.join(', ') || null },
    { key: 'players', label: 'Players', dir: 1, value: (g) => g.min ?? g.max, then: (g) => g.max ?? 0 },
    { key: 'time', label: 'Length', dir: 1, value: (g) => g.time && g.time.low, then: (g) => (g.time ? g.time.high : 0) },
    ...ratingNames.map((r) => ({
      key: r, label: r.replace(/\s*Rating$/, ''), rating: true, dir: -1, value: (g) => g.ratings[r],
    })),
    { key: 'pack', label: 'Pack', dir: 1, value: (g) => (g.pack ? packOrder(g.pack) : null), then: (g) => g.pack },
  ];

  $('head').replaceChildren(...state.columns.map((c) => {
    const button = el('button', { type: 'button', textContent: c.label });
    if (c.rating) button.title = `${c.key}, out of 10`;
    button.addEventListener('click', () => setSort(c.key, state.sort === c.key ? -state.dir : c.dir));
    const th = el('th', { scope: 'col', className: c.rating ? 'num' : '' }, button);
    th.dataset.key = c.key;
    return th;
  }));

  $('sort').replaceChildren(...state.columns.filter((c) => c.key !== 'tags').flatMap((c) => {
    const words = c.rating ? ['low to high', 'high to low']
      : c.key === 'name' ? ['A to Z', 'Z to A']
      : c.key === 'time' ? ['shortest first', 'longest first']
      : c.key === 'players' ? ['fewest needed first', 'most needed first'] : ['first to last', 'last to first'];
    const label = c.rating ? c.key : c.label;
    return [c.dir, -c.dir].map((d) => el('option', {
      value: `${c.key}|${d}`, textContent: `${label}: ${d === 1 ? words[0] : words[1]}`,
    }));
  }));
}

function setSort(key, dir) {
  state.sort = key;
  state.dir = dir;
  render();
}

function compare(a, b) {
  const col = state.columns.find((c) => c.key === state.sort);
  const order = (x, y) => (typeof x === 'string' && typeof y === 'string' ? x.localeCompare(y) : x < y ? -1 : x > y ? 1 : 0);
  const x = col.value(a), y = col.value(b);
  const noX = x === null || x === undefined, noY = y === null || y === undefined;
  if (noX !== noY) return noX ? 1 : -1; // missing values always go last
  let result = noX ? 0 : order(x, y);
  if (!result && col.then) result = order(col.then(a), col.then(b));
  return result * state.dir || a.name.localeCompare(b.name);
}

/* ---------- Filtering ---------- */

const radio = (name) => document.querySelector(`input[name="${name}"]:checked`).value;

function passesBasics(g) {
  const owned = radio('owned');
  if (owned !== 'all' && g.owned !== (owned === 'yes')) return false;

  const words = $('search').value.toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${g.name} ${g.game} ${g.description} ${g.comments} ${g.tags.join(' ')}`.toLowerCase();
  if (!words.every((w) => text.includes(w))) return false;

  // Games with an unknown player count or length are kept, not hidden.
  const players = parseInt($('players').value, 10);
  if (players > 0 && ((g.min !== null && players < g.min) || (g.max !== null && players > g.max))) return false;

  const limit = Number($('duration').value);
  if (limit && g.time && g.time.high > limit) return false;

  // A minimum rating does hide unrated games.
  for (const [id, column] of [['rating', 'Public Rating'], ['group-rating', 'Group Rating']]) {
    const least = Number($(id).value);
    if (least && !(g.ratings[column] >= least)) return false;
  }

  const pack = $('pack').value;
  // Some Jackbox games were sold on their own and have no pack, so check the store link too.
  if (pack === 'not-jackbox') return !g.pack && !isJackboxLink(g.store);
  return !pack || g.pack === pack;
}

function passesTags(g) {
  if (!state.tags.size) return true;
  const picked = [...state.tags];
  const has = (t) => g.tags.includes(t);
  const matches = radio('match') === 'all' ? picked.every(has) : picked.some(has);
  return radio('mode') === 'show' ? matches : !matches;
}

/* ---------- Drawing the list ---------- */

const votesText = (n) => `${n} vote${n === 1 ? '' : 's'}`;

function ratingCell(value, label, votes) {
  const td = el('td', { className: 'num' });
  td.dataset.label = label;
  if (value === null) td.append(el('span', { className: 'none', textContent: '–', title: 'Not rated' }));
  else {
    const bar = el('span', { className: 'bar' });
    bar.style.setProperty('--fill', `${Math.max(0, Math.min(10, value)) * 10}%`);
    td.append(el('span', { className: 'score', textContent: value.toFixed(1) }), bar);
    if (votes) td.append(el('span', { className: 'votes', textContent: votesText(votes) }));
  }
  return td;
}

function infoCell(text, label) {
  const td = el('td', {}, text ? el('span', { textContent: text }) : el('span', { className: 'none', textContent: '–', title: 'Unknown' }));
  td.dataset.label = label;
  return td;
}

const TAGS_IN_ROW = 3; // the rest show when the game is opened

const tagNodes = (tags) => tags.map((t) => el('span', { className: 'tag', textContent: state.spelling.get(t) }));

function gameRow(g) {
  const more = g.tags.length - TAGS_IN_ROW;
  const toggle = el('button', { type: 'button', className: 'toggle' }, g.name);
  toggle.setAttribute('aria-expanded', state.open.has(g.id));
  const tr = el('tr', { className: 'game' + (state.open.has(g.id) ? ' open' : '') },
    el('td', { className: 'name' }, toggle, g.owned ? null : el('span', { className: 'unowned', textContent: 'Not owned' })),
    el('td', { className: 'taglist' }, ...tagNodes(g.tags.slice(0, TAGS_IN_ROW)),
      more > 0 ? el('span', { className: 'more', textContent: `+${more} more` }) : null),
    infoCell(playersText(g), 'Players'),
    infoCell(g.timeText, 'Length'),
    ...state.columns.filter((c) => c.rating).map((c) => ratingCell(g.ratings[c.key], c.label, c.key === 'Group Rating' ? g.votes : 0)),
    infoCell(g.pack, 'Pack'));

  tr.addEventListener('click', () => {
    if (String(getSelection())) return; // let people select text without toggling
    const open = !state.open.has(g.id);
    if (open) { state.open.add(g.id); tr.after(detailRow(g)); }
    else { state.open.delete(g.id); tr.nextElementSibling.remove(); }
    tr.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', open);
  });
  return tr;
}

function detailRow(g) {
  const info = el('div', { className: 'info' });
  info.append(el('p', { className: g.description ? '' : 'none' }, ...withLinks(g.description || 'No description yet.')));
  if (g.tags.length > TAGS_IN_ROW) info.append(el('p', { className: 'all-tags' }, ...tagNodes(g.tags)));
  if (g.comments) info.append(el('p', { className: 'comment' }, el('strong', { textContent: 'Our notes: ' }), ...withLinks(g.comments)));
  if (g.good + g.bad) info.append(el('p', {}, el('strong', { textContent: 'This website: ' }), `${g.good} good, ${g.bad} bad`));
  if (g.votes && g.versions > 1) info.append(el('p', { className: 'source', textContent: `Group rating combines votes for every version of ${g.game}.` }));
  if (g.source) info.append(el('p', { className: 'source', textContent: `Public rating source: ${g.source}` }));

  const links = el('p', { className: 'links' });
  if (g.store) links.append(link(g.store, isJackboxLink(g.store) ? 'Jackbox page' : 'Open website'));
  if (g.steam) links.append(link(g.steam, 'Steam page'));
  if (RATING_FORM) {
    const rate = link(RATING_FORM + encodeURIComponent(g.name), 'Rate this game');
    rate.className = 'rate';
    links.prepend(rate);
  }
  if (links.childNodes.length) info.append(links);

  const box = el('div', { className: 'detail-box' }, info);
  if (g.images.length) {
    const shots = el('div', { className: 'shots' });
    g.images.forEach((src, i) => {
      const img = el('img', { src, alt: `${g.name}, picture ${i + 1}`, loading: 'lazy' });
      const button = el('button', { type: 'button', title: 'View larger' }, img);
      img.addEventListener('error', () => { button.remove(); if (!shots.childNodes.length) shots.remove(); });
      button.addEventListener('click', () => {
        const live = [...shots.querySelectorAll('img')];
        openViewer(live.map((x) => x.src), live.indexOf(img), g.name);
      });
      shots.append(button);
    });
    box.append(shots);
  }
  return el('tr', { className: 'detail' }, el('td', { colSpan: state.columns.length }, box));
}

function render() {
  if (!state.columns.length) return; // nothing loaded yet
  const basics = state.games.filter(passesBasics);
  const shown = basics.filter(passesTags).sort(compare);

  $('body').replaceChildren(...shown.flatMap((g) => (
    state.open.has(g.id) ? [gameRow(g), detailRow(g)] : [gameRow(g)])));
  $('games').hidden = !shown.length;
  $('count').textContent = `Showing ${shown.length} of ${state.games.length} games`;
  $('message').hidden = shown.length > 0;
  if (!shown.length) $('message').replaceChildren(el('p', { textContent: 'No games match these filters. Try removing a tag, or reset the filters.' }));

  for (const th of $('head').children) {
    if (th.dataset.key === state.sort) th.setAttribute('aria-sort', state.dir === 1 ? 'ascending' : 'descending');
    else th.removeAttribute('aria-sort');
  }
  $('sort').value = `${state.sort}|${state.dir}`;

  // The number on each tag:
  // AND: games that have it plus every selected tag (what picking it would leave, or hide).
  // OR, showing: all games that have it. OR, hiding: games with it that aren't hidden yet.
  const matchAll = radio('match') === 'all';
  const counted = matchAll ? basics.filter((g) => [...state.tags].every((t) => g.tags.includes(t)))
    : radio('mode') === 'hide' ? shown : basics;
  for (const chip of document.querySelectorAll('.chip')) {
    const from = !matchAll && state.tags.has(chip.dataset.tag) ? basics : counted;
    const n = from.filter((g) => g.tags.includes(chip.dataset.tag)).length;
    chip.querySelector('.n').textContent = n;
    chip.classList.toggle('empty', !n);
    chip.setAttribute('aria-pressed', state.tags.has(chip.dataset.tag));
  }
  $('tags-picked').textContent = state.tags.size ? ` (${state.tags.size} selected)` : '';
  $('filters').classList.toggle('hiding', radio('mode') === 'hide');
}

/* ---------- Picture viewer ---------- */

const viewer = { list: [], at: 0, name: '' };

function showPicture(at) {
  viewer.at = (at + viewer.list.length) % viewer.list.length;
  $('viewer-img').src = viewer.list[viewer.at];
  $('viewer-img').alt = `${viewer.name}, picture ${viewer.at + 1}`;
  $('viewer-pos').textContent = `${viewer.at + 1} of ${viewer.list.length}`;
}

function openViewer(list, at, name) {
  Object.assign(viewer, { list, name });
  $('prev').hidden = $('next').hidden = list.length < 2;
  showPicture(at);
  $('viewer').showModal();
}

$('prev').addEventListener('click', () => showPicture(viewer.at - 1));
$('next').addEventListener('click', () => showPicture(viewer.at + 1));
$('close').addEventListener('click', () => $('viewer').close());
$('viewer').addEventListener('click', (e) => { if (e.target === $('viewer')) $('viewer').close(); });
$('viewer').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') showPicture(viewer.at - 1);
  if (e.key === 'ArrowRight') showPicture(viewer.at + 1);
});

/* ---------- Friends' votes ---------- */

const nameKey = (name) => name.toLowerCase().replace(/\s+/g, ' ').trim();

// Reads the Game, Average and Votes columns, plus Good and Bad if they're there.
// The sheet has one row per Name. Ratings are combined for every version of a game;
// Good and Bad stay with the version they were given to.
// If this fails, the Group column stays empty and the rest of the page still works.
async function loadVotes(url) {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`error ${response.status}`);
    const { headers, records } = parseCSV(decode(await response.arrayBuffer()));
    if (!['Game', 'Average', 'Votes'].every((h) => headers.includes(h))) throw new Error('it needs Game, Average and Votes columns');
    const entries = new Map(state.games.map((g) => [nameKey(g.name), g]));
    const totals = new Map();
    for (const g of state.games) g.good = g.bad = 0;
    for (const r of records) {
      const entry = entries.get(nameKey(r['Game']));
      if (entry) {
        entry.good += number(r['Good']) || 0;
        entry.bad += number(r['Bad']) || 0;
      }
      const average = number(r['Average']), votes = number(r['Votes']);
      if (average === null || !votes) continue;
      const key = nameKey(entry ? entry.game : r['Game']);
      const total = totals.get(key) || { sum: 0, votes: 0 };
      total.sum += average * votes;
      total.votes += votes;
      totals.set(key, total);
    }
    for (const g of state.games) {
      g.versions = state.games.filter((other) => nameKey(other.game) === nameKey(g.game)).length;
      const total = totals.get(nameKey(g.game));
      if (!total) continue;
      g.ratings['Group Rating'] = total.sum / total.votes;
      g.votes = total.votes;
    }
    render();
  } catch (error) {
    console.warn(`Friends' votes couldn't be loaded: ${error.message}`);
  }
}

/* ---------- Starting up ---------- */

function start(buffer) {
  const { headers, records } = parseCSV(decode(buffer));
  if (!headers.includes('Name')) throw new Error('The file has no "Name" column.');
  // Any "... Rating" column gets shown. Group Rating comes from friends' votes, not the CSV.
  const ratingNames = headers.filter((h) => /Rating$/.test(h) && h !== 'Group Rating');
  if (VOTES_SHEET) ratingNames.splice(ratingNames.indexOf('Public Rating') + 1, 0, 'Group Rating');
  else $('group-rating').parentElement.style.display = 'none';
  state.spelling = new Map();
  state.games = records.map((r, i) => toGame(r, i, ratingNames, state.spelling));
  buildColumns(ratingNames);

  const packs = [...new Set(state.games.map((g) => g.pack).filter(Boolean))]
    .sort((a, b) => packOrder(a) - packOrder(b) || a.localeCompare(b));
  $('pack').append(...packs.map((p) => el('option', { value: p, textContent: p })));

  const tags = [...state.spelling.keys()].sort((a, b) => a.localeCompare(b));
  const makeChip = (t) => {
    const chip = el('button', { type: 'button', className: 'chip' }, state.spelling.get(t), el('span', { className: 'n' }));
    chip.dataset.tag = t;
    chip.addEventListener('click', () => {
      if (!state.tags.delete(t)) state.tags.add(t);
      render();
    });
    return chip;
  };
  $('tag-chips').replaceChildren(...tags.map(makeChip));
  $('tag-group').open = !matchMedia('(max-width: 900px)').matches; // starts folded on phones

  $('filters').hidden = false;
  render();
  if (VOTES_SHEET) loadVotes(VOTES_SHEET); // the list shows right away; votes appear when they arrive
}

$('filters').addEventListener('input', (e) => {
  if (e.target === $('sort')) {
    const [key, dir] = $('sort').value.split('|');
    setSort(key, Number(dir));
  } else render();
});
$('filters').addEventListener('submit', (e) => e.preventDefault());
$('filters').addEventListener('reset', () => {
  state.tags.clear();
  setTimeout(render); // wait for the browser to put the fields back first
});

async function load() {
  $('filters').reset(); // some browsers restore old filter choices on refresh
  try {
    const response = await fetch(DATA_FILE, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`${DATA_FILE} was not found (error ${response.status}).`);
    start(await response.arrayBuffer());
  } catch (error) {
    // Browsers block reading files when index.html is opened straight from a folder,
    // so offer a file picker. That also makes it easy to preview edits.
    console.error(error);
    $('filters').hidden = $('games').hidden = true;
    const local = location.protocol === 'file:';
    const picker = el('input', { type: 'file', accept: '.csv' });
    picker.addEventListener('change', async () => {
      try { $('message').hidden = true; start(await picker.files[0].arrayBuffer()); }
      catch (e) { $('message').hidden = false; $('message').append(el('p', { textContent: e.message })); }
    });
    $('message').hidden = false;
    $('message').replaceChildren(
      el('p', { textContent: local
        ? `You're previewing this page from your computer. Choose ${DATA_FILE} to load the list. Once the site is on GitHub Pages this happens by itself.`
        : `The game list couldn't be loaded. ${error.message}` }),
      ...(local ? [picker] : []));
  }
}

load();
