import { decryptJson } from './crypto.js';
import {
  matchResult, playerStats, killerPerkStats, survivorPerkStats, killsOf, teamOf,
} from './stats.js';

const LOW_SAMPLE = 5; // 판수가 이보다 적으면 흐리게 표시
const PW_KEY = 'dbd-scrim-pw';
const app = document.getElementById('app');
let data = null;
let catalog = {};
let players = new Map();

// ---------- 공용 도우미 ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (r) => (r == null ? '-' : `${(r * 100).toFixed(1)}%`);
const nameOf = (id) => players.get(id)?.name ?? id;
const playerLink = (id) => `<a href="#/player/${encodeURIComponent(id)}">${esc(nameOf(id))}</a>`;
const low = (n) => (n < LOW_SAMPLE ? ' class="low"' : '');
const RESULT_LABEL = { escaped: '탈출', sacrificed: '희생', killed: '처형' };

// 아이콘: 사전에 그림이 있으면 그림, 없으면 글자 타일. 마우스를 올리면 이름이 보인다.
// 사전 찾기: 한글 명칭으로 찾고, 없으면 영문명으로도 찾는다.
const enIndex = {};
function lookup(kind, name) {
  const table = catalog[kind];
  if (!table) return null;
  if (table[name]) return table[name];
  if (!enIndex[kind]) {
    enIndex[kind] = {};
    for (const e of Object.values(table)) enIndex[kind][e.en.toLowerCase()] = e;
  }
  return enIndex[kind][name.toLowerCase()] ?? null;
}

function icon(kind, name, shape = 'square') {
  if (!name) return `<span class="ico ico-empty ${shape}" title="없음"></span>`;
  const entry = lookup(kind, name);
  const label = esc(name);
  if (entry?.icon) {
    const r = entry.rarity != null ? ` r${entry.rarity}` : '';
    return `<span class="ico ico-img ${shape} k-${kind}${r}" title="${label}"><img src="${esc(entry.icon)}" alt="${label}" loading="lazy"></span>`;
  }
  const short = esc(name.replace(/\s|&/g, '').slice(0, 2));
  return `<span class="ico ico-text ${shape} k-${kind}" title="${label}" aria-label="${label}"><span>${short}</span></span>`;
}
const icons = (kind, names, shape, slots) => {
  const list = [...names];
  while (slots && list.length < slots) list.push(null);
  return list.map((n) => icon(kind, n, shape)).join('');
};

// ---------- 비밀번호 ----------
async function unlock(pw) {
  const res = await fetch('data/site-data.enc.json', { cache: 'no-store' });
  const bundle = await res.json();
  return decryptJson(bundle, pw);
}

async function start(pw, remember) {
  const msg = document.getElementById('gate-msg');
  try {
    if (msg) msg.textContent = '여는 중…';
    data = await unlock(pw);
  } catch {
    try { localStorage.removeItem(PW_KEY); } catch {}
    if (msg) msg.textContent = '비밀번호가 맞지 않습니다.';
    return;
  }
  try {
    if (remember) localStorage.setItem(PW_KEY, pw);
    sessionStorage.setItem(PW_KEY, pw);
  } catch {}
  try { catalog = await (await fetch('data/catalog.json')).json(); } catch { catalog = {}; }
  players = new Map(data.players.map((p) => [p.id, p]));
  document.getElementById('nav').hidden = false;
  window.addEventListener('hashchange', route);
  route();
}

document.getElementById('gate').addEventListener('submit', (e) => {
  e.preventDefault();
  start(document.getElementById('pw').value, document.getElementById('remember').checked);
});

let saved = null;
try { saved = sessionStorage.getItem(PW_KEY) ?? localStorage.getItem(PW_KEY); } catch {}
if (saved) start(saved, false);

// ---------- 라우팅 ----------
function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const [page, arg] = parts;
  let html;
  if (!page) html = viewMatches();
  else if (page === 'players') html = viewPlayers();
  else if (page === 'player' && players.has(arg)) html = viewPlayer(arg);
  else if (page === 'perks' && arg === 'killer') html = viewKillerPerks();
  else if (page === 'perks' && arg === 'survivor') html = viewSurvivorPerks();
  else html = '<p>페이지를 찾을 수 없습니다. <a href="#/">경기 목록으로</a></p>';
  const banner = data.sample ? '<p class="banner">지금 보이는 기록은 화면 확인용 가짜 데이터입니다.</p>' : '';
  app.innerHTML = banner + html;
  for (const a of document.querySelectorAll('#nav a')) {
    a.classList.toggle('on', a.getAttribute('href') === '#/' + (page ?? '') + (arg && page === 'perks' ? '/' + arg : ''));
  }
  app.querySelectorAll('table.sortable').forEach(makeSortable);
  window.scrollTo(0, 0);
}

// ---------- 경기 목록 ----------
function viewMatches() {
  const ms = [...data.matches].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  if (!ms.length) return '<p>아직 기록된 내전이 없습니다.</p>';
  return `<h1>경기 기록</h1>` + ms.map((m, i) => matchCard(m, i === 0)).join('');
}

function matchCard(m, open) {
  const r = matchResult(data, m);
  const team = (t) => `<div class="team ${r.winner === t ? 'win' : ''}">
      <div class="team-head"><span class="tag t${t}">${t}팀</span><b class="score">${r.score[t]}</b>${r.winner === t ? '<span class="badge win">승리</span>' : ''}</div>
      <div class="members">${m.teams[t].map(playerLink).join(', ')}</div></div>`;
  const sets = [1, 2, 3, 4].map((s) => {
    const gs = r.games.filter((g) => g.set === s);
    if (!gs.length) return '';
    return `<section class="set"><h3>${s}세트</h3>${gs.map((g) => gameView(g, m)).join('')}</section>`;
  }).join('');
  return `<article class="match">
    <header class="match-head">
      <div class="date">${esc(m.date)}${r.complete ? '' : ' <span class="badge">진행 중 ' + r.games.length + '/8</span>'}</div>
      <div class="teams">${team('A')}<div class="vs">${r.winner ? 'vs' : '<span class="badge draw">무승부</span>'}</div>${team('B')}</div>
    </header>
    <details${open ? ' open' : ''}><summary>게임 ${r.games.length}판 자세히</summary>${sets}</details>
  </article>`;
}

function gameView(g) {
  const k = killsOf(g);
  return `<div class="game">
    <div class="game-head">
      <span class="tag t${g.killerTeam}">${g.killerTeam}팀 킬러</span>
      ${icon('killers', g.killer.character, 'portrait')}
      <div><div class="who">${playerLink(g.killer.player)} · ${esc(g.killer.character)}</div>
      <div class="muted small">${esc(g.map)}</div></div>
      <div class="kills"><b>${k}</b>킬</div>
    </div>
    <div class="loadout killer-loadout">
      <span class="grp">${icons('killerPerks', g.killer.perks, 'perk', 4)}</span>
      <span class="grp">${icons('killerAddons', g.killer.addons, 'square', 2)}</span>
      <span class="grp">${icon('offerings', g.killer.offering, 'offering')}</span>
    </div>
    <ul class="survivors">${g.survivors.map((s) => `<li class="${s.result}">
      <div class="surv-name">${playerLink(s.player)} <span class="badge r-${s.result}">${RESULT_LABEL[s.result] ?? esc(s.result)}</span></div>
      <div class="loadout">
        <span class="grp">${icons('survivorPerks', s.perks, 'perk', 4)}</span>
        <span class="grp">${icon('items', s.item, 'square')}${icons('itemAddons', s.addons, 'square small', 2)}</span>
        <span class="grp">${icon('offerings', s.offering, 'offering')}</span>
      </div></li>`).join('')}</ul>
  </div>`;
}

// ---------- 플레이어 ----------
function viewPlayers() {
  const rows = data.players.map((p) => ({ p, s: playerStats(data, p.id) })).filter((x) => x.s.matches > 0);
  rows.sort((a, b) => (b.s.winRate ?? -1) - (a.s.winRate ?? -1) || b.s.matches - a.s.matches);
  return `<h1>플레이어 순위</h1>
  <p class="muted small">열 제목을 누르면 정렬됩니다. 무승부는 승률에 넣지 않습니다. ${LOW_SAMPLE}판 미만 수치는 흐리게 표시합니다.</p>
  <div class="scroll"><table class="sortable">
    <thead><tr><th>이름</th><th class="n">내전</th><th class="n">승</th><th class="n">무</th><th class="n">패</th><th class="n">승률</th>
    <th class="n">킬러 판</th><th class="n">킬률</th><th class="n">생존자 판</th><th class="n">탈출률</th></tr></thead>
    <tbody>${rows.map(({ p, s }) => `<tr>
      <td>${playerLink(p.id)}</td><td class="n">${s.matches}</td><td class="n">${s.wins}</td><td class="n">${s.draws}</td><td class="n">${s.losses}</td>
      <td class="n" data-v="${s.winRate ?? -1}">${pct(s.winRate)}</td>
      <td class="n">${s.killerGames}</td><td class="n" data-v="${s.killRate ?? -1}"><span${low(s.killerGames)}>${pct(s.killRate)}</span></td>
      <td class="n">${s.survivorGames}</td><td class="n" data-v="${s.escapeRate ?? -1}"><span${low(s.survivorGames)}>${pct(s.escapeRate)}</span></td>
    </tr>`).join('')}</tbody></table></div>`;
}

function topList(counts, kind, n = 8) {
  const list = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, n);
  if (!list.length) return '<p class="muted">기록 없음</p>';
  return `<ul class="perk-list">${list.map(([name, c]) => `<li>${icon(kind, name, 'perk')}<span>${esc(name)}</span><b>${c}회</b></li>`).join('')}</ul>`;
}

function viewPlayer(id) {
  const p = players.get(id);
  const s = playerStats(data, id);
  const killers = Object.entries(s.byKiller).sort((a, b) => b[1].games - a[1].games);
  const ms = data.matches.filter((m) => teamOf(m, id)).sort((a, b) => b.date.localeCompare(a.date));
  return `<h1>${esc(p.name)}</h1>
  <p class="muted small">스팀 아이디: ${p.steamIds.map(esc).join(', ')}</p>
  <div class="stat-tiles">
    <div class="tile"><div class="label">승률</div><div class="big">${pct(s.winRate)}</div><div class="muted small">${s.matches}전 ${s.wins}승 ${s.draws}무 ${s.losses}패</div></div>
    <div class="tile"><div class="label">킬러 킬률</div><div class="big">${pct(s.killRate)}</div><div class="muted small">${s.killerGames}판 ${s.kills}킬</div></div>
    <div class="tile"><div class="label">생존자 탈출률</div><div class="big">${pct(s.escapeRate)}</div><div class="muted small">${s.survivorGames}판 ${s.escapes}탈출</div></div>
  </div>
  <h2>사용한 킬러</h2>
  ${killers.length ? `<table><thead><tr><th>킬러</th><th class="n">판</th><th class="n">킬</th><th class="n">킬률</th></tr></thead><tbody>
    ${killers.map(([name, c]) => `<tr><td class="with-ico">${icon('killers', name, 'portrait small')}${esc(name)}</td><td class="n">${c.games}</td><td class="n">${c.kills}</td><td class="n">${pct(c.kills / (c.games * 4))}</td></tr>`).join('')}
  </tbody></table>` : '<p class="muted">기록 없음</p>'}
  <div class="two-col">
    <div><h2>자주 쓴 킬러 퍽</h2>${topList(s.killerPerks, 'killerPerks')}</div>
    <div><h2>자주 쓴 생존자 퍽</h2>${topList(s.survivorPerks, 'survivorPerks')}</div>
  </div>
  <h2>참가한 내전</h2>
  ${ms.map((m) => matchCard(m, false)).join('')}`;
}

// ---------- 퍽 통계 ----------
function perkTable(rows, kind, rateLabel, rateKey, countLabel) {
  return `<div class="scroll"><table class="sortable">
    <thead><tr><th>퍽</th><th class="n">${countLabel}</th><th class="n">채용률</th><th class="n">${rateLabel}</th></tr></thead>
    <tbody>${rows.map((r) => `<tr>
      <td class="with-ico">${icon(kind, r.name, 'perk')}<span>${esc(r.name)}</span></td>
      <td class="n">${r.uses}</td><td class="n" data-v="${r.pickRate}">${pct(r.pickRate)}</td>
      <td class="n" data-v="${r[rateKey] ?? -1}"><span${low(r.uses)}>${pct(r[rateKey])}</span></td></tr>`).join('')}</tbody>
  </table></div>`;
}

function viewKillerPerks() {
  const rows = killerPerkStats(data);
  return `<h1>킬러 퍽 통계</h1>
  <p class="muted small">채용률 = 그 퍽을 낀 게임 수 ÷ 전체 ${data.games.length}게임. 킬률 = 그 게임들의 킬 합 ÷ (게임 수 × 4).
  퍽 자체의 효과뿐 아니라 쓴 사람과 상황의 결과도 섞여 있습니다.</p>
  ${perkTable(rows, 'killerPerks', '킬률', 'killRate', '채용 게임')}`;
}

function viewSurvivorPerks() {
  const rows = survivorPerkStats(data);
  return `<h1>생존자 퍽 통계</h1>
  <p class="muted small">채용률 = 그 퍽을 낀 생존자 수 ÷ 전체 ${data.games.length * 4}명. 생존률 = 그중 탈출한 비율.
  퍽 자체의 효과뿐 아니라 쓴 사람과 상황의 결과도 섞여 있습니다.</p>
  ${perkTable(rows, 'survivorPerks', '생존률', 'escapeRate', '채용 수')}`;
}

// ---------- 표 정렬 ----------
function makeSortable(table) {
  const ths = table.tHead.rows[0].cells;
  [...ths].forEach((th, i) => {
    th.tabIndex = 0;
    const sort = () => {
      const dir = th.dataset.dir === 'desc' ? 'asc' : 'desc';
      [...ths].forEach((h) => delete h.dataset.dir);
      th.dataset.dir = dir;
      const body = table.tBodies[0];
      const val = (tr) => {
        const td = tr.cells[i];
        if (td.dataset.v != null) return Number(td.dataset.v);
        const n = Number(td.textContent.replace(/[^\d.-]/g, ''));
        return td.classList.contains('n') && !Number.isNaN(n) ? n : td.textContent.trim();
      };
      const rows = [...body.rows].sort((a, b) => {
        const x = val(a), y = val(b);
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ko');
        return dir === 'asc' ? c : -c;
      });
      rows.forEach((r) => body.appendChild(r));
    };
    th.addEventListener('click', sort);
    th.addEventListener('keydown', (e) => { if (e.key === 'Enter') sort(); });
  });
}
