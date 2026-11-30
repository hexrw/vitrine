'use strict';

const app = document.getElementById('app');
const tools = document.getElementById('tools');
const lightbox = document.getElementById('lightbox');

const COLUMNS = [
  { status: 'busy', label: 'Working' },
  { status: 'waiting', label: 'Waiting on you' },
  { status: 'idle', label: 'Idle' },
  { status: 'ended', label: 'Ended' },
];
const STATUS_LABEL = { busy: 'Working', waiting: 'Waiting on you', idle: 'Idle', ended: 'Ended' };
const GROUPS = [
  { key: 'video', kinds: ['video'], one: 'video', many: 'videos', label: 'Videos' },
  { key: 'image', kinds: ['image'], one: 'screenshot', many: 'screenshots', label: 'Screenshots' },
  { key: 'diagram', kinds: ['diagram'], one: 'diagram', many: 'diagrams', label: 'Diagrams' },
  { key: 'file', kinds: ['pdf', 'html', 'text', 'file'], one: 'file', many: 'files', label: 'Files' },
  { key: 'link', kinds: ['link'], one: 'link', many: 'links', label: 'Links' },
  { key: 'note', kinds: ['note'], one: 'note', many: 'notes', label: 'Notes' },
];
const ICONS = {
  video: 'M4 2.5v11l9.5-5.5z',
  image: 'M1 2.5h14v11H1zM2.5 4v8h11V4zM3.5 11l3-3.5 2 2.5 1.5-1.5 2.5 2.5z',
  diagram: 'M2 1.5h5v4H5.2v2h5.6V9.5H13v5H8v-5h1.6V8.7H4V9.5h3v5H2v-5h1V5.5H2z',
  file: 'M3.5 1.5h6l3 3v10h-9z',
  link: 'M7 4.5H4.5a3.5 3.5 0 0 0 0 7H7V10H4.5a2 2 0 0 1 0-4H7zM9 4.5V6h2.5a2 2 0 0 1 0 4H9v1.5h2.5a3.5 3.5 0 0 0 0-7zM5.5 7.25h5v1.5h-5z',
  note: 'M2 3h12v1.5H2zM2 7.25h12v1.5H2zM2 11.5h8V13H2z',
};

const prefs = {
  get(key, fallback) {
    try { return localStorage.getItem('vitrine.' + key) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('vitrine.' + key, value); } catch { /* private window */ }
  },
};
const state = {
  view: prefs.get('view', 'board'),
  project: prefs.get('project', ''),
  evidenceOnly: prefs.get('evidence', '0') === '1',
  showHidden: false,
  query: '',
  endedLimit: 12,
  sessions: [],
  fingerprint: '',
};
let timer = null;
let current = null; // the open session page

// ------------------------------------------------------------------ helpers

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return el;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  path.setAttribute('fill-rule', 'evenodd');
  svg.append(path);
  return svg;
}

const fileUrl = (key) => '/files/' + key.split('/').map(encodeURIComponent).join('/');

async function api(path, options) {
  const res = await fetch(path, options);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  return res.json();
}

function ago(ms) {
  if (!ms) return '';
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  if (s < 86400 * 14) return Math.round(s / 86400) + ' d ago';
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function stamp(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return time;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ', ' + time;
}

function clock(seconds) {
  const s = Math.max(0, Math.round(seconds || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function bytes(n) {
  if (n === null || n === undefined) return '';
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}

function sessionName(s) {
  let name = s.name || (s.cwd || '').split('/').filter(Boolean).pop() || s.id.slice(0, 8);
  if (s.ticket && name.toUpperCase().startsWith(s.ticket)) {
    name = name.slice(s.ticket.length).replace(/^[\s:–-]+/, '') || name;
  }
  return name;
}

// a session named only by its ticket shows the ticket once, not twice
const ticketTag = (s) => s.ticket && sessionName(s) !== s.ticket && h('span', { class: 'ticket' }, s.ticket);

// tall pages are cropped to their top; wide or small shots are shown whole, centred on the stage
function fitShot(img) {
  const tall = img.naturalHeight > img.naturalWidth * 0.8;
  img.style.objectFit = tall ? 'cover' : 'scale-down';
  img.style.objectPosition = tall ? 'top' : 'center';
}

function groupCounts(counts) {
  return GROUPS.map((g) => ({ ...g, n: g.kinds.reduce((sum, k) => sum + (counts[k] || 0), 0) }))
    .filter((g) => g.n > 0);
}

const totalShown = (s) => Object.values(s.counts || {}).reduce((a, b) => a + b, 0);
const lastActive = (s) => Math.max(s.updated_at || 0, s.last_item_at || 0, s.started_at || 0);

function countsLine(s) {
  const groups = groupCounts(s.counts || {});
  if (!groups.length) return null;
  return h('div', { class: 'counts' }, groups.map((g) => {
    const text = g.n + ' ' + (g.n === 1 ? g.one : g.many);
    return h('span', { title: text, 'aria-label': text }, icon(g.key), g.n);
  }));
}

// -------------------------------------------------------------------- board

function visibleSessions() {
  const q = state.query.trim().toLowerCase();
  return state.sessions.filter((s) => {
    if (s.archived && !state.showHidden) return false;
    if (state.project && s.project !== state.project) return false;
    if (state.evidenceOnly && !totalShown(s)) return false;
    if (q && ![s.name, s.ticket, s.project, s.cwd, s.id].some((v) => (v || '').toLowerCase().includes(q))) {
      return false;
    }
    return true;
  }).sort((a, b) => lastActive(b) - lastActive(a));
}

function card(s) {
  const shown = totalShown(s);
  return h('a', { class: 'card' + (shown ? '' : ' plain'), href: '#/s/' + s.id },
    s.cover && h('img', {
      class: 'cover', src: fileUrl(s.cover), alt: '', loading: 'lazy', onload: (e) => fitShot(e.target),
    }),
    h('div', { class: 'body' },
      h('div', { class: 'name' }, ticketTag(s), sessionName(s)),
      s.status === 'waiting' && s.waiting_for && h('div', { class: 'asks' }, s.waiting_for),
      countsLine(s),
      h('div', { class: 'where' },
        h('span', {}, s.project || ''),
        h('span', {}, ago(lastActive(s))),
        s.archived ? h('span', {}, 'hidden') : null)));
}

function renderBoard() {
  const sessions = visibleSessions();
  if (!state.sessions.length) {
    app.replaceChildren(h('div', { class: 'session' }, h('div', { class: 'empty' },
      h('strong', {}, 'No sessions yet'),
      'Sessions appear here as soon as Claude Code is running on this machine. ',
      'To bring in older ones, run ', h('code', {}, 'vitrine import-history'), '.')));
    return;
  }
  if (state.view === 'list') {
    app.replaceChildren(h('div', { class: 'list' }, h('table', {},
      h('thead', {}, h('tr', {},
        ['Status', 'Session', 'Project', 'Shown', 'Last active'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, sessions.map((s) => h('tr', {},
        h('td', { class: 'status' }, h('span', { class: 'dot ' + s.status }), STATUS_LABEL[s.status] || s.status),
        h('td', {}, h('a', { href: '#/s/' + s.id }, ticketTag(s), sessionName(s))),
        h('td', {}, s.project || ''),
        h('td', { class: 'num' }, countsLine(s) || ''),
        h('td', { class: 'when' }, ago(lastActive(s)))))))));
    return;
  }
  app.replaceChildren(h('div', { class: 'board' }, COLUMNS.map((col) => {
    const mine = sessions.filter((s) => (STATUS_LABEL[s.status] ? s.status : 'idle') === col.status);
    const limit = col.status === 'ended' ? state.endedLimit : Infinity;
    return h('section', { class: 'column' },
      h('h2', {}, h('span', { class: 'dot ' + col.status }), col.label, h('span', { class: 'n' }, mine.length)),
      h('div', { class: 'stack' },
        mine.slice(0, limit).map(card),
        !mine.length && h('p', { class: 'hint' }, 'None'),
        mine.length > limit && h('button', {
          class: 'more',
          onclick: () => { state.endedLimit += 40; renderBoard(); },
        }, 'Show ' + Math.min(40, mine.length - limit) + ' more')));
  })));
}

function renderBoardTools() {
  const projects = {};
  for (const s of state.sessions) {
    if (s.project && (!s.archived || state.showHidden)) projects[s.project] = (projects[s.project] || 0) + 1;
  }
  const names = Object.keys(projects).sort((a, b) => projects[b] - projects[a]);
  if (state.project && !projects[state.project]) names.unshift(state.project);
  const viewButton = (view, label) => h('button', {
    type: 'button', 'aria-pressed': String(state.view === view),
    onclick: () => { state.view = view; prefs.set('view', view); renderBoardTools(); renderBoard(); },
  }, label);
  const search = h('input', {
    type: 'search', placeholder: 'Find a session', 'aria-label': 'Find a session', value: state.query,
    oninput: (e) => { state.query = e.target.value; renderBoard(); },
  });
  tools.replaceChildren(...[
    search,
    h('select', {
      'aria-label': 'Project',
      onchange: (e) => { state.project = e.target.value; prefs.set('project', state.project); renderBoard(); },
    },
    h('option', { value: '' }, 'All projects'),
    names.map((p) => h('option', { value: p, selected: p === state.project }, p + ' (' + (projects[p] || 0) + ')'))),
    h('label', {}, h('input', {
      type: 'checkbox', checked: state.evidenceOnly,
      onchange: (e) => {
        state.evidenceOnly = e.target.checked; prefs.set('evidence', e.target.checked ? '1' : '0'); renderBoard();
      },
    }), 'Only with something to show'),
    state.sessions.some((s) => s.archived) && h('label', {}, h('input', {
      type: 'checkbox', checked: state.showHidden,
      onchange: (e) => { state.showHidden = e.target.checked; renderBoardTools(); renderBoard(); },
    }), 'Hidden too'),
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Layout' },
      viewButton('board', 'Board'), viewButton('list', 'List')),
  ].filter(Boolean)); // replaceChildren would print a skipped `false` as text
  return search;
}

async function loadBoard(force) {
  let data;
  try {
    data = await api('/api/sessions');
  } catch (error) {
    if (force) app.replaceChildren(h('div', { class: 'session' }, h('div', { class: 'empty' },
      h('strong', {}, 'The Vitrine server did not answer'), String(error.message))));
    return;
  }
  const fingerprint = JSON.stringify(data.sessions);
  if (!force && fingerprint === state.fingerprint) return;
  const firstLoad = !state.fingerprint;
  state.fingerprint = fingerprint;
  state.sessions = data.sessions;
  if (force || firstLoad || !tools.contains(document.activeElement)) renderBoardTools();
  renderBoard();
}

// ------------------------------------------------------------------ session

function placard(item, extra) {
  return h('figcaption', { class: 'placard' },
    h('div', { class: 'words' },
      item.title && h('div', { class: 'title' }, item.title),
      item.caption && h('div', { class: 'caption' }, item.caption),
      h('div', { class: 'fine' }, extra, h('span', {}, stamp(item.created_at)))),
    removeButton(item));
}

function removeButton(item) {
  const button = h('button', { class: 'remove', type: 'button' }, 'Remove');
  let armed = null;
  button.addEventListener('click', async () => {
    if (!armed) {
      button.textContent = 'Remove for good?';
      button.classList.add('armed');
      armed = setTimeout(() => {
        armed = null; button.textContent = 'Remove'; button.classList.remove('armed');
      }, 3500);
      return;
    }
    clearTimeout(armed);
    button.disabled = true;
    try {
      await api('/api/items/' + item.id, { method: 'DELETE' });
      await loadSession(current.id);
    } catch (error) {
      button.disabled = false;
      button.textContent = 'Could not remove: ' + error.message;
    }
  });
  return button;
}

const original = (item, label) => item.object_key &&
  h('a', { href: fileUrl(item.object_key), target: '_blank', rel: 'noopener' }, label || 'Open original');

function rowExhibit(item, iconName, main, sub) {
  return h('figure', { class: 'exhibit wide ' + item.kind, 'data-group': groupOf(item.kind) },
    h('div', { class: 'row' }, icon(iconName),
      h('div', { class: 'main' }, main, h('div', { class: 'sub' }, sub)),
      removeButton(item)));
}

const groupOf = (kind) => (GROUPS.find((g) => g.kinds.includes(kind)) || { key: kind }).key;
const RANK = ['video', 'image', 'diagram', 'html', 'pdf', 'text', 'file', 'note', 'link'];
const rankOf = (kind) => (RANK.indexOf(kind) + 1) || RANK.length + 1;

const builders = {
  video(item) {
    const video = h('video', {
      controls: true, preload: 'metadata', playsinline: true,
      src: fileUrl(item.object_key), poster: item.poster_key && fileUrl(item.poster_key),
    });
    const chapters = (item.meta.chapters || []).map((c) => {
      const button = h('button', { type: 'button', onclick: () => { video.currentTime = c.t; video.play(); } },
        h('b', {}, clock(c.t)), c.label);
      button.dataset.t = c.t;
      return button;
    });
    video.addEventListener('timeupdate', () => {
      let active = null;
      for (const b of chapters) if (Number(b.dataset.t) <= video.currentTime + 0.05) active = b;
      for (const b of chapters) b.classList.toggle('on', b === active);
    });
    const figure = h('figure', { class: 'exhibit wide video', 'data-group': 'video' },
      h('div', { class: 'glass' }, video),
      chapters.length > 0 && h('div', { class: 'chapters' }, chapters),
      placard(item, [
        h('span', {}, 'Video' + (item.meta.duration ? ', ' + clock(item.meta.duration) : '')),
        item.meta.url && h('span', {}, item.meta.url),
        original(item, 'Open file')]));
    const width = (item.meta.crop && item.meta.crop.w) || (item.meta.viewport && item.meta.viewport.width);
    if (width) figure.style.maxWidth = Math.max(420, Math.round(width * (item.meta.crop ? 1.5 : 1))) + 'px';
    return figure;
  },
  image(item) {
    const img = h('img', { src: fileUrl(item.object_key), alt: item.title || 'Screenshot', loading: 'lazy' });
    img.addEventListener('load', () => fitShot(img));
    return h('figure', { class: 'exhibit image', 'data-group': 'image' },
      h('button', {
        class: 'glass', type: 'button', 'aria-label': 'Enlarge: ' + (item.title || 'screenshot'),
        onclick: () => openLightbox(item.id),
      }, img),
      placard(item, [h('span', {}, 'Screenshot')]));
  },
  diagram(item) {
    const glass = h('div', { class: 'glass' }, h('pre', {}, item.body || ''));
    drawDiagram(glass, item);
    return h('figure', { class: 'exhibit wide diagram', 'data-group': 'diagram' },
      glass, placard(item, [h('span', {}, 'Diagram')]));
  },
  text(item) {
    const pre = h('pre', {}, 'Loading…');
    fetch(fileUrl(item.object_key), { headers: { Range: 'bytes=0-65535' } })
      .then((r) => r.text())
      .then((t) => { pre.textContent = t + ((item.size || 0) > 65536 ? '\n… (open the file for the rest)' : ''); })
      .catch(() => { pre.textContent = 'This file could not be loaded.'; });
    return h('figure', { class: 'exhibit wide text', 'data-group': 'file' },
      h('div', { class: 'glass' }, pre),
      placard(item, [h('span', {}, 'Text, ' + bytes(item.size)), original(item, 'Open file')]));
  },
  html(item) {
    return h('figure', { class: 'exhibit wide html', 'data-group': 'file' },
      h('div', { class: 'glass' }, h('iframe', {
        src: fileUrl(item.object_key), sandbox: 'allow-scripts', loading: 'lazy', title: item.title || 'Page',
      })),
      placard(item, [h('span', {}, 'Page'), original(item, 'Open in a tab')]));
  },
  pdf(item) {
    const figure = rowExhibit(item, 'file',
      h('a', { href: fileUrl(item.object_key), target: '_blank', rel: 'noopener' }, item.title || 'PDF'),
      [item.caption, item.caption && ' ', 'PDF, ' + bytes(item.size)]);
    const toggle = h('button', { class: 'more', type: 'button' }, 'Read it here');
    let frame = null;
    toggle.addEventListener('click', () => {
      if (frame) { frame.remove(); frame = null; toggle.textContent = 'Read it here'; return; }
      frame = h('div', { class: 'glass' }, h('iframe', { src: fileUrl(item.object_key), title: item.title || 'PDF' }));
      figure.append(frame);
      toggle.textContent = 'Close the PDF';
    });
    figure.querySelector('.row').insertBefore(toggle, figure.querySelector('.remove'));
    return figure;
  },
  file(item) {
    return rowExhibit(item, 'file',
      h('a', { href: fileUrl(item.object_key) + '?download=1' }, item.title || 'File'),
      [item.caption, item.caption && ' ', 'Download, ' + bytes(item.size)]);
  },
  link(item) {
    let host = item.url;
    try { host = new URL(item.url).host; } catch { /* keep the raw text */ }
    const safe = /^https?:\/\//i.test(item.url || '') ? item.url : '#';
    return rowExhibit(item, 'link',
      h('a', { href: safe, target: '_blank', rel: 'noopener noreferrer' }, item.title || item.url),
      [item.caption, item.caption && ' ', host]);
  },
  note(item) {
    return h('figure', { class: 'exhibit wide note', 'data-group': 'note' },
      h('div', { class: 'glass' }, item.body || ''),
      placard(item, [h('span', {}, 'Note')]));
  },
};

let mermaidLoading = null;
function loadMermaid() {
  if (!mermaidLoading) {
    mermaidLoading = new Promise((resolve, reject) => {
      const script = h('script', { src: '/vendor/mermaid.min.js' });
      script.onload = () => {
        window.mermaid.initialize({
          startOnLoad: false, securityLevel: 'strict',
          theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'neutral',
          // edge labels sit on the case colour, not on the dark theme's grey slab
          themeVariables: {
            edgeLabelBackground: getComputedStyle(document.documentElement).getPropertyValue('--case').trim(),
          },
        });
        resolve(window.mermaid);
      };
      script.onerror = () => reject(new Error('the diagram renderer is missing (ui/vendor/mermaid.min.js)'));
      document.head.append(script);
    });
  }
  return mermaidLoading;
}

async function drawDiagram(glass, item) {
  const id = 'diagram-' + item.id;
  try {
    const mermaid = await loadMermaid();
    const { svg } = await mermaid.render(id, item.body || '');
    glass.innerHTML = svg;
  } catch (error) {
    document.getElementById('d' + id)?.remove();
    document.getElementById(id)?.remove();
    glass.replaceChildren(h('pre', {}, item.body || ''),
      h('p', { class: 'hint' }, 'This diagram could not be drawn: ' + String(error.message || error).split('\n')[0]));
  }
}

function renderSessionHead(s) {
  const waiting = s.status === 'waiting' && s.waiting_for ? ': ' + s.waiting_for : '';
  const resume = 'cd ' + JSON.stringify(s.cwd || '.') + ' && claude --resume ' + s.id;
  const copy = h('button', { type: 'button' }, 'Copy resume command');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(resume); copy.textContent = 'Copied'; } catch { copy.textContent = resume; }
    setTimeout(() => { copy.textContent = 'Copy resume command'; }, 2500);
  });
  const hide = h('button', { type: 'button' }, s.archived ? 'Show on the board again' : 'Hide from the board');
  hide.addEventListener('click', async () => {
    await api('/api/sessions/' + s.id, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ archived: !s.archived }),
    });
    current.headKey = '';
    hide.blur();
    loadSession(s.id);
  });
  return [
    h('a', { class: 'back', href: '#/' }, 'All sessions'),
    h('h1', {}, ticketTag(s), sessionName(s)),
    h('div', { class: 'facts' },
      h('span', { class: 'state' }, h('span', { class: 'dot ' + s.status }), (STATUS_LABEL[s.status] || s.status) + waiting),
      s.project && h('span', {}, s.project),
      s.branch && s.branch !== 'HEAD' && h('span', {}, s.branch),
      s.pr_url && /^https?:\/\//i.test(s.pr_url) && h('a', { href: s.pr_url, target: '_blank', rel: 'noopener noreferrer' }, 'Pull request'),
      h('span', {}, 'Started ' + stamp(s.started_at)),
      h('span', {}, 'Active ' + ago(Math.max(s.updated_at || 0, s.started_at || 0))),
      copy, hide),
    s.summary && h('p', { class: 'summary' }, s.summary),
  ];
}

function applyFilter() {
  for (const node of current.nodes.values()) {
    node.hidden = current.filter !== 'all' && node.dataset.group !== current.filter;
  }
  for (const button of current.filters.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.group === current.filter));
  }
}

function renderFilters(items) {
  const counts = {};
  for (const item of items) counts[item.kind] = (counts[item.kind] || 0) + 1;
  const groups = groupCounts(counts);
  if (!groups.some((g) => g.key === current.filter)) current.filter = 'all';
  const button = (group, label) => h('button', {
    type: 'button', 'data-group': group,
    onclick: () => { current.filter = group; applyFilter(); },
  }, label);
  current.filters.replaceChildren(...(groups.length > 1
    ? [button('all', 'Everything ' + items.length), ...groups.map((g) => button(g.key, g.label + ' ' + g.n))]
    : []));
}

async function loadSession(id) {
  let data;
  try {
    data = await api('/api/sessions/' + id);
  } catch (error) {
    if (!current || current.id !== id || !current.nodes.size) {
      app.replaceChildren(h('div', { class: 'session' },
        h('a', { class: 'back', href: '#/' }, 'All sessions'),
        h('div', { class: 'empty' }, h('strong', {}, 'This session could not be opened'), String(error.message))));
    }
    return;
  }
  if (!current || current.id !== id) {
    current = {
      id, nodes: new Map(), items: [], filter: 'all', headKey: '',
      head: h('div', {}), filters: h('div', { class: 'filters' }),
      grid: h('div', { class: 'exhibits' }), empty: h('div', {}),
    };
    app.replaceChildren(h('div', { class: 'session' }, current.head, current.filters, current.grid, current.empty));
  }
  const s = data.session;
  const headKey = JSON.stringify([s.name, s.status, s.waiting_for, s.summary, s.pr_url, s.archived, s.branch,
    Math.floor(Date.now() / 60000)]);
  if (headKey !== current.headKey && !current.head.contains(document.activeElement)) {
    current.headKey = headKey;
    current.head.replaceChildren(...renderSessionHead(s).filter(Boolean));
    document.title = (ticketTag(s) ? s.ticket + ' ' : '') + sessionName(s) + ' – Vitrine';
  }
  const ids = new Set(data.items.map((i) => i.id));
  for (const [itemId, node] of current.nodes) {
    if (!ids.has(itemId)) { node.remove(); current.nodes.delete(itemId); }
  }
  for (const item of data.items) {
    if (current.nodes.has(item.id)) continue;
    const node = (builders[item.kind] || builders.file)(item);
    current.nodes.set(item.id, node);
    // pictures first: videos, then screenshots, diagrams, files, notes and links
    node.dataset.rank = rankOf(item.kind);
    const later = [...current.grid.children].find((n) => Number(n.dataset.rank) > rankOf(item.kind));
    current.grid.insertBefore(node, later || null);
  }
  current.items = data.items;
  renderFilters(data.items);
  applyFilter();
  current.empty.replaceChildren(...(data.items.length ? [] : [h('div', { class: 'empty' },
    h('strong', {}, 'Nothing to show yet'),
    'This session has not put anything in Vitrine. Ask it: ',
    h('code', {}, 'show me this with vitrine'), '.')]));
}

// ----------------------------------------------------------------- lightbox

let lightboxReturn = null;
function openLightbox(itemId) {
  const images = current.items.filter((i) => i.kind === 'image');
  let index = images.findIndex((i) => i.id === itemId);
  if (index < 0) return;
  lightboxReturn = document.activeElement;
  const img = h('img', { alt: '' });
  const frame = h('div', { class: 'frame' }, img);
  const title = h('div', { class: 'title' });
  const caption = h('div', { class: 'caption' });
  const place = h('span', {});
  const close = h('button', { type: 'button', onclick: closeLightbox }, 'Close');
  const show = (next) => {
    index = (next + images.length) % images.length;
    const item = images[index];
    img.src = fileUrl(item.object_key);
    img.alt = item.title || 'Screenshot';
    title.textContent = item.title || '';
    caption.textContent = item.caption || '';
    place.textContent = (index + 1) + ' of ' + images.length;
    frame.classList.remove('actual');
  };
  img.addEventListener('click', (e) => { e.stopPropagation(); frame.classList.toggle('actual'); });
  frame.addEventListener('click', closeLightbox);
  lightbox.replaceChildren(frame, h('div', { class: 'bar' },
    h('div', { class: 'words' }, title, caption), place,
    images.length > 1 && h('button', { type: 'button', onclick: () => show(index - 1) }, 'Previous'),
    images.length > 1 && h('button', { type: 'button', onclick: () => show(index + 1) }, 'Next'),
    h('button', { type: 'button', onclick: () => frame.classList.toggle('actual') }, 'Actual size'),
    close));
  lightbox.onkeydown = (e) => {
    if (e.key === 'Escape') closeLightbox();
    if (e.key === 'ArrowLeft') show(index - 1);
    if (e.key === 'ArrowRight') show(index + 1);
  };
  show(index);
  lightbox.hidden = false;
  document.body.style.overflow = 'hidden';
  close.focus();
}

function closeLightbox() {
  lightbox.hidden = true;
  document.body.style.overflow = '';
  lightbox.replaceChildren();
  if (lightboxReturn && lightboxReturn.focus) lightboxReturn.focus();
}

// ------------------------------------------------------------------ routing

function route() {
  clearInterval(timer);
  if (!lightbox.hidden) closeLightbox();
  const match = location.hash.match(/^#\/s\/([\w.-]+)/);
  if (match) {
    current = null;
    tools.replaceChildren();
    app.replaceChildren();
    loadSession(match[1]);
    timer = setInterval(() => { if (!document.hidden) loadSession(match[1]); }, 6000);
  } else {
    current = null;
    document.title = 'Vitrine';
    state.fingerprint = '';
    loadBoard(true);
    timer = setInterval(() => { if (!document.hidden) loadBoard(false); }, 8000);
  }
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
route();
