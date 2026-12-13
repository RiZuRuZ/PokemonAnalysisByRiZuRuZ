'use strict';
/* Champions Team Tuner: browser UI. Plain DOM, no framework. All text from the server or scraped pages goes in via textContent. */

const $ = (id) => document.getElementById(id);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  let data = null; try { data = await res.json(); } catch { /* not JSON */ }
  return { ok: res.ok, status: res.status, data };
}
function toast(msg) { const t = h('div', { class: 'toast', role: 'status' }, msg); document.body.append(t); setTimeout(() => t.remove(), 2400); }
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
const pct = (x) => `${Math.round(x * 100)}%`;
const signed = (d) => `${d >= 0 ? '+' : '−'}${Math.abs(d * 100).toFixed(1)}%`;
const sprite = (species) => `/api/sprite/${encodeURIComponent(species)}`;
function monImg(species, size, extra = '') {
  return h('img', { src: sprite(species), alt: species, style: `width:${size}px;height:${size}px;object-fit:contain;${extra}`, onerror: (e) => { e.target.style.visibility = 'hidden'; } });
}

const TYPE_COLORS = { Normal: '#57534E', Fire: '#C2410C', Water: '#1D4ED8', Electric: '#A16207', Grass: '#15803D', Ice: '#0E7490', Fighting: '#B91C1C',
  Poison: '#7E22CE', Ground: '#92400E', Flying: '#4F46E5', Psychic: '#BE185D', Bug: '#4D7C0F', Rock: '#78716C', Ghost: '#6B21A8', Dragon: '#4338CA',
  Dark: '#44403C', Steel: '#52606D', Fairy: '#BE185D' };
const typeBadge = (t) => h('span', { class: 'type', style: `background:${TYPE_COLORS[t] || '#52606D'}` }, t);
const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const STAT_LABEL = { hp: 'HP', atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe' };
const LOCK_OPTS = [['none', 'Free'], ['species', 'Keep Pokémon'], ['full', 'Keep exact set']];
const LOCK_BADGE = { species: 'Pokémon locked', full: 'Set locked' };

const state = {
  sets: [], locks: Array(6).fill('none'), budget: Number(localStorage.getItem('budget')) || 30,
  meta: [], speciesCache: {}, lists: null, runId: null, summary: null, saved: [], savedRows: new Set(),
};

/* ---------- theme ---------- */
function applyTheme(t) {
  document.documentElement.className = t;
  localStorage.setItem('theme', t);
  $('themeBtn').textContent = t === 'dark' ? '☀ Light mode' : '☾ Dark mode';
}
$('themeBtn').onclick = () => applyTheme(document.documentElement.className === 'dark' ? 'light' : 'dark');
applyTheme(document.documentElement.className === 'light' ? 'light' : 'dark');

/* ---------- data helpers ---------- */
async function species(name) {
  if (!state.speciesCache[name]) {
    const r = await api(`/api/species/${encodeURIComponent(name)}`);
    state.speciesCache[name] = r.ok ? r.data : { name, types: [], baseStats: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, abilities: [], moves: [] };
  }
  return state.speciesCache[name];
}
async function lists() { if (!state.lists) state.lists = (await api('/api/dexlists')).data; return state.lists; }
function natureOf(name) { return (state.lists?.natures || []).find((n) => n.name === name) || { name }; }
function statTotal(base, sp, stat, nature) {
  if (stat === 'hp') return base + sp + 75;
  const mult = nature.plus === stat ? 1.1 : nature.minus === stat ? 0.9 : 1;
  return Math.floor((base + sp + 20) * mult);
}
const spSum = (evs) => STATS.reduce((a, s) => a + (evs?.[s] || 0), 0);
function saveLocal() {
  localStorage.setItem('team', JSON.stringify({ sets: state.sets, locks: state.locks }));
}
async function currentPaste() {
  const r = await api('/api/paste', { method: 'POST', body: { sets: state.sets } });
  return r.data?.paste || '';
}

/* ---------- team panel ---------- */
function showErrors(el, errors) { el.hidden = !errors?.length; el.textContent = (errors || []).join('\n'); }

async function renderTeam() {
  const grid = $('teamGrid'); grid.replaceChildren();
  $('teamHint').hidden = !state.sets.length;
  if (!state.sets.length) { $('pasteBox').hidden = false; return; }
  for (let i = 0; i < state.sets.length; i++) {
    const s = state.sets[i];
    const sp = await species(s.species);
    const lock = state.locks[i];
    grid.append(h('button', { class: 'mon', onclick: () => openEditor(i), 'aria-label': `Edit ${s.species}` },
      lock !== 'none' ? h('span', { class: `lockbadge ${lock}` }, '🔒 ' + LOCK_BADGE[lock]) : null,
      monImg(s.species, 84),
      h('span', { class: 'name' }, s.species),
      h('span', { class: 'row', style: 'gap:4px' }, sp.types.map(typeBadge)),
      h('span', { class: 'small muted' }, `${s.item || 'No item'} · ${s.nature || 'Serious'}`),
      h('span', { class: 'moves' }, s.moves.map((m) => h('span', {}, m)))));
  }
}

$('editPasteBtn').onclick = async () => {
  $('pasteBox').hidden = false;
  if (state.sets.length) $('pasteInput').value = await currentPaste();
  $('pasteInput').focus();
};
$('cancelPasteBtn').onclick = () => { if (state.sets.length) $('pasteBox').hidden = true; showErrors($('teamErrors'), []); };
$('loadTeamBtn').onclick = async () => {
  const r = await api('/api/team', { method: 'POST', body: { paste: $('pasteInput').value } });
  if (!r.ok) return showErrors($('teamErrors'), r.data?.errors || ['Could not read that team.']);
  const w = r.data.warnings || [];
  showErrors($('teamErrors'), w.length ? ['Heads up: ' + w.join('; ') + '. Pokémon with no stat points get a standard spread when tuning starts; you can also set them by clicking the Pokémon.'] : []);
  state.sets = r.data.sets; state.locks = Array(6).fill('none');
  $('pasteBox').hidden = true; saveLocal(); renderTeam();
};
$('copyTeamBtn').onclick = async () => {
  if (!state.sets.length) return toast('Load a team first');
  await navigator.clipboard.writeText(await currentPaste()).catch(() => {});
  toast('Team copied in Showdown format');
};

/* ---------- edit dialog ---------- */
async function openEditor(i) {
  const L = await lists();
  const draft = JSON.parse(JSON.stringify(state.sets[i]));
  draft.evs = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0, ...(draft.evs || {}) };
  while (draft.moves.length < 4) draft.moves.push('');
  let lock = state.locks[i];
  let moveSlot = 3;
  const sp = await species(draft.species);
  const usage = (await api(`/api/usage/${encodeURIComponent(draft.species)}`)).data || { moves: {}, items: {} };
  const ov = $('editOverlay');

  const dlId = `moves-${i}`;
  const itemsDl = h('datalist', { id: 'items-dl' }, L.items.map((n) => h('option', { value: n })));
  const movesDl = h('datalist', { id: dlId }, sp.moves.map((n) => h('option', { value: n })));
  const errBox = h('div', { class: 'errors', hidden: true });

  const lockSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Lock' });
  const drawLock = () => lockSeg.replaceChildren(...LOCK_OPTS.map(([v, label]) =>
    h('button', { class: v === lock ? 'on' : '', 'aria-pressed': String(v === lock), onclick: () => { lock = v; drawLock(); } }, label)));
  drawLock();

  const abilitySel = h('select', { 'aria-label': 'Ability', onchange: (e) => { draft.ability = e.target.value; } },
    [...new Set([draft.ability, ...sp.abilities])].filter(Boolean).map((a) => h('option', { value: a, selected: a === draft.ability }, a)));
  const itemIn = h('input', { type: 'text', list: 'items-dl', value: draft.item || '', 'aria-label': 'Item', oninput: (e) => { draft.item = e.target.value; } });
  const natureNote = h('span', { class: 'small muted' });
  const natureSel = h('select', { 'aria-label': 'Nature', onchange: (e) => { draft.nature = e.target.value; drawNature(); drawStats(); } },
    L.natures.map((n) => h('option', { value: n.name, selected: n.name === (draft.nature || 'Serious') }, n.name)));
  const drawNature = () => {
    const n = natureOf(draft.nature || 'Serious');
    natureNote.textContent = n.plus ? `+${STAT_LABEL[n.plus]} −${STAT_LABEL[n.minus]}` : 'neutral';
  };
  drawNature();

  const moveInputs = draft.moves.map((m, k) => h('input', { type: 'text', list: dlId, value: m, 'aria-label': `Move ${k + 1}`,
    onfocus: () => { moveSlot = k; }, oninput: (e) => { draft.moves[k] = e.target.value; } }));
  const allUsed = Object.entries(usage.moves || {}).sort((a, b) => b[1] - a[1]);
  const topMoves = allUsed.filter(([m]) => !draft.moves.includes(m)).slice(0, 8);
  const chips = h('div', { class: 'row', style: 'gap:6px' },
    topMoves.length ? topMoves.map(([m, f]) => h('button', { class: 'chip', title: `Put ${m} in the selected move slot`,
      onclick: () => { draft.moves[moveSlot] = m; moveInputs[moveSlot].value = m; } }, `${m} ${pct(f)}`))
      : h('span', { class: 'small muted' }, allUsed.length ? 'This set already has all the moves the meta teams use.' : 'No usage data yet for this Pokémon. Refresh the meta to get it.'));

  const statsBox = h('div', { class: 'stats' });
  const drawStats = () => {
    const used = spSum(draft.evs), n = natureOf(draft.nature || 'Serious');
    statsBox.replaceChildren(
      h('div', { class: 'spread' }, h('b', {}, 'Stat Points'), h('span', { class: 'small muted' }, `${used} / 66 · left: ${66 - used}`)),
      ...STATS.map((st) => {
        const v = draft.evs[st] || 0;
        const cls = n.plus === st ? 'up' : n.minus === st ? 'down' : '';
        return h('div', { class: 'statrow' },
          h('span', { class: cls }, STAT_LABEL[st] + (cls === 'up' ? ' ▲' : cls === 'down' ? ' ▼' : '')),
          h('span', { class: 'muted' }, sp.baseStats[st]),
          h('b', {}, statTotal(sp.baseStats[st], v, st, n)),
          h('input', { type: 'range', min: 0, max: 32, value: v, 'aria-label': `${STAT_LABEL[st]} stat points`,
            oninput: (e) => {
              let nv = Number(e.target.value);
              const others = used - v;
              if (others + nv > 66) nv = 66 - others;
              draft.evs[st] = nv; drawStats();
              const again = statsBox.querySelector(`input[aria-label="${STAT_LABEL[st]} stat points"]`); if (again) again.focus();
            } }),
          h('span', { style: 'text-align:right' }, v));
      }));
  };
  drawStats();

  const close = () => { ov.hidden = true; ov.replaceChildren(); };
  const save = async () => {
    const sets = state.sets.slice(); sets[i] = { ...draft, moves: draft.moves.filter((m) => m.trim()) };
    const r = await api('/api/paste', { method: 'POST', body: { sets } });
    if (!r.ok) return showErrors(errBox, r.data?.errors || ['That set is not legal.']);
    state.sets = sets; state.locks[i] = lock; saveLocal(); close(); renderTeam();
  };

  ov.replaceChildren(h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Edit ${draft.species}` },
    itemsDl, movesDl,
    h('div', { class: 'spread' }, h('h2', {}, `Edit slot ${i + 1} · ${draft.species}`), h('button', { class: 'close', 'aria-label': 'Close', onclick: close }, '×')),
    h('div', { class: 'row', style: 'gap:16px' },
      monImg(draft.species, 96, 'background:var(--bg);border-radius:12px'),
      h('div', { style: 'display:flex;flex-direction:column;gap:6px;flex:1 1 200px' }, h('b', { style: 'font-size:20px' }, draft.species), h('div', { class: 'row', style: 'gap:4px' }, sp.types.map(typeBadge))),
      h('div', { style: 'display:flex;flex-direction:column;gap:6px' }, h('span', { class: 'label' }, 'Lock'), lockSeg)),
    h('p', { class: 'small muted', style: 'margin:0' }, 'Free: the tuner may replace this Pokémon. Keep Pokémon: it stays, but its set can change. Keep exact set: nothing about it changes.'),
    h('div', { class: 'g3' },
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'Ability'), abilitySel),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'Item'), itemIn),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'Nature'), natureSel, natureNote)),
    h('div', { class: 'g4' }, moveInputs),
    h('div', { style: 'display:flex;flex-direction:column;gap:6px' }, h('span', { class: 'label' }, 'Most used moves · click to swap into the selected slot'), chips),
    statsBox, errBox,
    h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { class: 'btn', onclick: close }, 'Cancel'), h('button', { class: 'btn primary', onclick: save }, 'Save'))));
  ov.hidden = false;
  ov.onclick = (e) => { if (e.target === ov) close(); };
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  for (const id of ['editOverlay', 'viewOverlay']) if (!$(id).hidden) { $(id).hidden = true; $(id).replaceChildren(); }
});

/* ---------- meta panel ---------- */
function fmtDate(iso) { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); }
function renderMeta(data) {
  state.meta = data.teams || [];
  const n = state.meta.length, when = fmtDate(data.cachedAt);
  $('metaStatus').textContent = n ? `${when ? `Meta updated ${when} · ` : ''}${n} opponent team${n === 1 ? '' : 's'}` : 'No opponent teams yet';
  const list = $('metaList');
  list.replaceChildren(...(state.meta.length ? state.meta.map((t) => h('div', { class: 'spread' },
    h('span', {}, t.label), h('span', { class: 'row', style: 'gap:6px' }, h('span', { class: 'muted small' }, `weight ${Number(t.weight).toFixed(1)}`),
      h('button', { class: 'x', 'aria-label': `Remove ${t.label}`, title: 'Remove', onclick: async () => { await api(`/api/meta/${encodeURIComponent(t.id)}`, { method: 'DELETE' }); loadMetaList(); } }, '×'))))
    : [h('span', { class: 'muted' }, 'Click “Refresh from pokemon-zone” to download recent Reg M-D tournament teams, or paste an opponent yourself.')]));
  const w = data.warnings || [];
  $('metaWarnings').hidden = !w.length; $('metaWarnings').textContent = w.slice(0, 6).join('\n') + (w.length > 6 ? `\n… ${w.length - 6} more` : '');
  $('metaWarnings').style.whiteSpace = 'pre-wrap';
}
async function loadMetaList() { const r = await api('/api/meta'); if (r.ok) renderMeta(r.data); }
$('refreshMetaBtn').onclick = async () => {
  const b = $('refreshMetaBtn'); b.disabled = true; b.textContent = 'Downloading teams…';
  const r = await api('/api/meta/refresh', { method: 'POST' });
  b.disabled = false; b.textContent = 'Refresh from pokemon-zone';
  if (r.ok) renderMeta(r.data); else toast(r.data?.error || 'Refresh failed');
};
$('addOppBtn').onclick = () => { $('oppBox').hidden = false; $('oppInput').focus(); };
$('oppCancelBtn').onclick = () => { $('oppBox').hidden = true; showErrors($('oppErrors'), []); };
$('oppAddBtn').onclick = async () => {
  const r = await api('/api/meta/user', { method: 'POST', body: { paste: $('oppInput').value, weight: Number($('oppWeight').value) || 1 } });
  if (!r.ok) return showErrors($('oppErrors'), r.data?.errors || ['Could not read that team.']);
  $('oppInput').value = ''; $('oppBox').hidden = true; showErrors($('oppErrors'), []); toast(`Added ${r.data.label}`); loadMetaList();
};

/* ---------- search ---------- */
function drawBudget() { for (const b of $('budgetSeg').children) { const on = Number(b.dataset.min) === state.budget; b.className = on ? 'on' : ''; b.setAttribute('aria-pressed', String(on)); } }
$('budgetSeg').onclick = (e) => { const m = Number(e.target.dataset?.min); if (m) { state.budget = m; localStorage.setItem('budget', m); drawBudget(); } };
drawBudget();

let es = null;
$('startBtn').onclick = async () => {
  if (state.runId) { await api(`/api/search/${state.runId}/stop`, { method: 'POST' }); $('startBtn').disabled = true; $('startBtn').textContent = 'Stopping… finishing the final check'; return; }
  if (!state.sets.length) return toast('Load your team first');
  const r = await api('/api/search', { method: 'POST', body: { paste: await currentPaste(), locks: state.locks, timeBudgetMin: state.budget } });
  if (!r.ok) return showErrors($('teamErrors'), r.data?.errors || ['Could not start.']);
  showErrors($('teamErrors'), []);
  state.runId = r.data.runId;
  $('startBtn').textContent = 'Stop early'; $('progressPanel').hidden = false; $('progressTitle').textContent = 'Tuning…';
  $('progressText').textContent = 'Scoring your original team…'; $('progressBar').style.width = '0%'; $('progressBest').textContent = '';
  es = new EventSource(`/api/search/${state.runId}/events`);
  es.addEventListener('progress', (e) => {
    const p = JSON.parse(e.data);
    if (p.phase === 'final') { $('progressText').textContent = `Re-checking the best teams with more battles (${p.step} of ${p.steps})…`; return; }
    if (p.phase === 'explain') { $('progressText').textContent = 'Working out which changes helped…'; $('progressBar').style.width = '100%'; return; }
    const left = Math.max(0, Math.ceil((p.budgetMs - p.elapsedMs) / 60000));
    $('progressText').textContent = `Generation ${p.generation} · ${p.battles.toLocaleString()} battles · ${left} min left`;
    $('progressBar').style.width = `${Math.min(100, (100 * p.elapsedMs) / (p.budgetMs * 0.75))}%`;
    $('progressBest').textContent = `Best so far: ${pct(p.bestWinRate)} win rate (quick estimate, re-checked at the end)`;
  });
  const finish = () => { es?.close(); es = null; state.runId = null; $('startBtn').disabled = false; $('startBtn').textContent = 'Start tuning'; };
  es.addEventListener('done', (e) => { finish(); $('progressTitle').textContent = 'Done'; $('progressBar').style.width = '100%'; showResults(JSON.parse(e.data)); });
  es.addEventListener('error', (e) => {
    if (e.data) { finish(); $('progressTitle').textContent = 'Something went wrong'; $('progressText').textContent = JSON.parse(e.data).message; }
  });
};

/* ---------- results ---------- */
function candidates(s) { return [{ label: 'Your original team', c: s.baseline, idx: 0 }, ...s.top.map((c, k) => ({ label: `#${k + 1}`, c, idx: k + 1 }))]; }
function describeChange(x, sets) {
  const who = sets?.[x.slot]?.species || `Slot ${x.slot + 1}`;
  if (x.kind === 'species') return `Slot ${x.slot + 1}: ${x.from} → ${x.to}`;
  if (x.kind === 'statPoints') return `${who}: stat points ${x.from} → ${x.to}`;
  return `${who}: ${x.kind} ${x.from || '(none)'} → ${x.to || '(none)'}`;
}
function showResults(s) {
  state.summary = s; state.savedRows = new Set();
  $('resultsPanel').hidden = false;
  $('resultsSub').textContent = `${plural(s.battles, 'battle')} · ${plural(s.meta.length, 'opponent')} · ${s.minutes < 1 ? '<1' : Math.round(s.minutes)} min`;
  const rows = candidates(s);
  const base = s.baseline.winRate;
  const table = $('resultsTable');
  table.replaceChildren(h('tr', {}, h('th', {}, 'Team'), h('th', {}, 'Win rate'), h('th', {}, 'vs original'), h('th', {}, 'Changes'), h('th', {}, '')),
    ...rows.map((r) => h('tr', {},
      h('td', {}, h('button', { class: 'linkbtn', onclick: () => viewCandidate(r) }, h('span', {}, r.label), h('span', { class: 'minis' }, r.c.sets.map((x) => monImg(x.species, 28))))),
      h('td', {}, `${pct(r.c.winRate)} `, h('span', { class: 'small muted' }, `(${pct(r.c.ci95[0])}–${pct(r.c.ci95[1])})`)),
      h('td', {}, r.idx === 0 ? h('span', { class: 'muted' }, '—') : h('span', { class: r.c.winRate - base >= 0 ? 'plus' : 'minus' }, signed(r.c.winRate - base))),
      h('td', {}, r.idx === 0 ? '—' : String(r.c.changes.length)),
      h('td', {}, r.idx === 0 ? '' : h('button', { class: 'btn', 'data-row': r.idx, onclick: (e) => saveCandidate(r, e.target) }, state.savedRows.has(r.idx) ? 'Saved ✓' : 'Save')))));
  if (!s.top.length) table.append(h('tr', {}, h('td', { colspan: 5, class: 'muted' }, 'All six Pokémon are fully locked, so there was nothing to change. This is your team’s score against the meta.')));

  const ex = $('explainBox');
  ex.replaceChildren(...(s.notices?.length ? [h('div', { class: 'warn', style: 'white-space:pre-wrap;align-self:stretch' }, s.notices.join('\n'))] : []),
    h('b', {}, s.top.length ? 'Why #1 is better' : 'Matchups'),
    ...(s.explanations.length ? s.explanations.map((t) => h('div', {}, t)) : s.top.length ? [h('div', { class: 'muted' }, 'The best team found is your original team. Try a longer time budget or unlock more Pokémon.')] : []),
    ...s.matchups.map((t) => h('div', { class: 'muted' }, t)));

  const best = s.top[0] || s.baseline;
  const bestIdx = s.top.length ? 1 : 0;
  const pBase = Object.fromEntries(s.baseline.perOpponent.map((o) => [o.metaId, o.winRate]));
  const pBest = Object.fromEntries(best.perOpponent.map((o) => [o.metaId, o.winRate]));
  const replay = (cand, metaId, text) => h('a', { href: `/api/replay/${s.runId}/${cand}/${encodeURIComponent(metaId)}`, target: '_blank', rel: 'noopener' }, text);
  $('oppTable').replaceChildren(h('tr', {}, h('th', {}, 'Opponent'), h('th', {}, 'Original'), bestIdx ? h('th', {}, '#1') : null, h('th', {}, 'Watch a battle')),
    ...s.meta.map((m) => h('tr', {},
      h('td', {}, m.label), h('td', {}, pct(pBase[m.id] ?? 0)),
      bestIdx ? h('td', {}, h('span', { class: (pBest[m.id] ?? 0) >= (pBase[m.id] ?? 0) ? 'plus' : 'minus' }, pct(pBest[m.id] ?? 0))) : null,
      h('td', {}, h('span', { class: 'row', style: 'gap:12px' }, replay(0, m.id, 'Original ▶'), bestIdx ? replay(1, m.id, '#1 ▶') : null)))));
  $('resultsPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function runInfo(s) { return { startedAt: s.startedAt, minutes: s.minutes, battles: s.battles, metaCachedAt: s.metaCachedAt, metaCount: s.meta.length }; }
async function saveCandidate(r, btn) {
  const s = state.summary;
  const res = await api('/api/saved', { method: 'POST', body: { paste: r.c.paste, locks: s.locks, winRate: r.c.winRate, ci95: r.c.ci95, baselineWinRate: s.baseline.winRate, changes: r.c.changes, run: runInfo(s) } });
  if (!res.ok) return toast('Could not save');
  state.savedRows.add(r.idx); if (btn) btn.textContent = 'Saved ✓';
  const rowBtn = document.querySelector(`#resultsTable button[data-row="${r.idx}"]`); if (rowBtn) rowBtn.textContent = 'Saved ✓';
  toast(`Saved as “${res.data.name}”`); loadSaved();
}
function viewCandidate(r) {
  const s = state.summary;
  openView({ title: r.idx === 0 ? 'Your original team' : `Team ${r.label}`,
    sub: `${pct(r.c.winRate)} win rate (${pct(r.c.ci95[0])}–${pct(r.c.ci95[1])})` + (r.idx ? ` · ${signed(r.c.winRate - s.baseline.winRate)} vs original` : ''),
    sets: r.c.sets, paste: r.c.paste, changes: r.c.changes, locks: s.locks,
    onSave: r.idx ? (btn) => saveCandidate(r, btn) : null, savedAlready: state.savedRows.has(r.idx) });
}

/* ---------- team view dialog ---------- */
async function openView(v) {
  const ov = $('viewOverlay');
  const close = () => { ov.hidden = true; ov.replaceChildren(); };
  const bySlot = {}; for (const x of v.changes || []) (bySlot[x.slot] ??= []).push(x);
  const cards = [];
  for (let i = 0; i < v.sets.length; i++) {
    const s = v.sets[i], ch = bySlot[i] || [];
    const has = (k) => ch.some((x) => x.kind === k);
    const newMoves = new Set(ch.filter((x) => x.kind === 'move').map((x) => x.to));
    const sp = await species(s.species);
    const field = (text, on) => h('span', { class: on ? 'hl' : '' }, text);
    cards.push(h('div', { class: `mon${ch.length ? ' changed' : ''}`, style: 'cursor:default' },
      monImg(s.species, 72),
      h('span', { class: 'name' }, field(s.species, has('species'))),
      h('span', { class: 'row', style: 'gap:4px' }, sp.types.map(typeBadge)),
      h('span', { class: 'small' }, field(s.item || 'No item', has('item')), ' · ', field(s.nature || 'Serious', has('nature'))),
      h('span', { class: 'small' }, field(s.ability || '', has('ability'))),
      h('span', { class: 'small', style: 'display:flex;flex-direction:column;gap:2px' }, s.moves.map((m) => field('• ' + m, newMoves.has(m)))),
      h('span', { class: 'small' }, field(STATS.filter((k) => s.evs?.[k]).map((k) => `${s.evs[k]} ${STAT_LABEL[k]}`).join(' / ') || 'No stat points', has('statPoints')))));
  }
  const saveBtn = v.onSave ? h('button', { class: 'btn primary', onclick: (e) => v.onSave(e.target) }, v.savedAlready ? 'Saved ✓' : 'Save this team') : null;
  ov.replaceChildren(h('div', { class: 'dialog wide', role: 'dialog', 'aria-modal': 'true', 'aria-label': v.title },
    h('div', { class: 'spread' }, h('div', {}, h('h2', {}, v.title), h('div', { class: 'small muted' }, v.sub)), h('button', { class: 'close', 'aria-label': 'Close', onclick: close }, '×')),
    h('div', { class: 'grid6' }, cards),
    h('div', { style: 'display:flex;flex-direction:column;gap:6px;font-size:14px' },
      h('b', {}, v.changes?.length ? 'Changes from your original team (highlighted)' : 'No changes from your original team'),
      (v.changes || []).map((x) => h('div', {}, describeChange(x, v.sets)))),
    h('div', { class: 'row', style: 'justify-content:flex-end' },
      v.extraButtons || null,
      h('button', { class: 'btn', onclick: async () => { await navigator.clipboard.writeText(v.paste).catch(() => {}); toast('Copied in Showdown format'); } }, 'Copy Showdown paste'),
      h('button', { class: 'btn', onclick: () => { state.sets = v.sets; state.locks = (v.locks || Array(6).fill('none')).slice(); saveLocal(); renderTeam(); close(); toast('Loaded as your team'); window.scrollTo({ top: 0, behavior: 'smooth' }); } }, 'Use as starting team'),
      saveBtn)));
  ov.hidden = false;
  ov.onclick = (e) => { if (e.target === ov) close(); };
}

/* ---------- saved teams ---------- */
async function loadSaved() {
  const r = await api('/api/saved'); state.saved = r.ok ? r.data : [];
  const box = $('savedList');
  if (!state.saved.length) return box.replaceChildren(h('span', { class: 'muted' }, 'Nothing saved yet. Save a team from the results to keep it here.'));
  box.replaceChildren(...state.saved.map((t) => {
    const species = t.paste.split(/\n\s*\n/).map((b) => b.trim().split('\n')[0]).filter(Boolean).map((l) => l.split('@')[0].replace(/\(([MF])\)/, '').replace(/^.*\((.*)\)\s*$/, '$1').trim());
    return h('button', { class: 'saved', onclick: () => viewSaved(t) },
      h('span', { style: 'display:flex;flex-direction:column;gap:2px;flex:1 1 220px' }, h('b', { style: 'font-size:15px' }, t.name),
        h('span', { class: 'small muted' }, `Saved ${fmtDate(t.savedAt)} · ${plural(t.run.battles, 'battle')} vs ${plural(t.run.metaCount, 'team')}`)),
      h('span', { class: 'minis' }, species.map((x) => monImg(x, 32))),
      h('span', { style: 'min-width:150px;text-align:right' }, `${pct(t.winRate)} `, h('span', { class: t.winRate >= t.baselineWinRate ? 'plus' : 'minus' }, `(${signed(t.winRate - t.baselineWinRate)})`)));
  }));
}
async function viewSaved(t) {
  const r = await api('/api/team', { method: 'POST', body: { paste: t.paste } });
  const sets = r.data?.sets || [];
  if (!sets.length) return toast('This saved team is no longer legal: ' + (r.data?.errors || []).join('; '));
  const rename = h('button', { class: 'btn', onclick: async () => {
    const name = prompt('New name', t.name); if (!name) return;
    await api(`/api/saved/${t.id}`, { method: 'PATCH', body: { name } }); $('viewOverlay').hidden = true; loadSaved(); } }, 'Rename');
  const del = h('button', { class: 'btn', onclick: async () => {
    if (!confirm(`Delete “${t.name}”?`)) return;
    await api(`/api/saved/${t.id}`, { method: 'DELETE' }); $('viewOverlay').hidden = true; loadSaved(); } }, 'Delete');
  openView({ title: t.name, sub: `${pct(t.winRate)} win rate (${pct(t.ci95[0])}–${pct(t.ci95[1])}) · ${signed(t.winRate - t.baselineWinRate)} vs original · saved ${fmtDate(t.savedAt)}`,
    sets, paste: t.paste, changes: t.changes, locks: t.locks, extraButtons: [rename, del] });
}

/* ---------- start ---------- */
(async () => {
  await lists();
  try { const t = JSON.parse(localStorage.getItem('team') || 'null'); if (t?.sets?.length === 6) { state.sets = t.sets; state.locks = t.locks || state.locks; } } catch { /* ignore */ }
  renderTeam(); loadMetaList(); loadSaved();
})();
