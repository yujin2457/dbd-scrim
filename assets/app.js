import { decryptJson } from './crypto.js';
import { mergeBotResults } from './bot-results.js';
import {
  matchResult, playerStats, killerPerkStats, killerCharStats, killerDetailStats, survivorPerkStats, killsOf, teamOf, normalize, isSimple, gamesOfMatch,
} from './stats.js';
import { ratings, RATING_BASE, KILLER_WEIGHT, TIER_SCALE } from './rating.js';
import { KILLER_TIERS, TIER_VALUE, tierOf } from './killer-tiers.js';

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
  const d = normalize(await decryptJson(bundle, pw));
  // 디스코드 봇이 올린 추천 표·남은 발전기 (없거나 못 풀면 그냥 넘어감)
  try {
    const r = await fetch('data/bot-results.enc.json', { cache: 'no-store' });
    if (r.ok) mergeBotResults(d, await decryptJson(await r.json(), pw));
  } catch {}
  return d;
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
  else if (page === 'killer' && arg) html = viewKiller(arg);
  else if (page === 'rating') html = viewRating();
  else if (page === 'tiers') html = viewTiers(arg === 'detail');
  else html = '<p>페이지를 찾을 수 없습니다. <a href="#/">경기 목록으로</a></p>';
  const banner = data.sample ? '<p class="banner">지금 보이는 기록은 화면 확인용 가짜 데이터입니다.</p>' : '';
  app.innerHTML = banner + html;
  for (const a of document.querySelectorAll('#nav a')) {
    const href = a.getAttribute('href');
    a.classList.toggle('on', href === '#/' + (page ?? '') + (arg && page === 'perks' ? '/' + arg : '')
      || (page === 'killer' && href === '#/perks/killer'));
  }
  app.querySelectorAll('table.sortable').forEach(makeSortable);
  window.scrollTo(0, 0);
}

// ---------- 경기 목록 ----------
function viewMatches() {
  const ms = [...data.matches].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  if (!ms.length) return '<p>아직 기록된 내전이 없습니다.</p>';
  return `<h1>경기 기록</h1>` + ms.map((m) => matchCard(m, false)).join('');
}

// 점수판 한 줄: 킬러 초상화 | 이름 | 해골 4칸 + 킬 수 (B팀은 좌우 반전)
function sbRow(t, pid, g, cold) {
  const k = g ? killsOf(g) : null;
  const skulls = [0, 1, 2, 3].map((i) => `<i class="sk${k != null && i < k ? ' on' : ''}">${SKULL}</i>`).join('');
  return `<div class="sb-row">
    ${g ? icon('killers', g.killer.character, 'portrait sb') : '<span class="ico ico-empty portrait sb"></span>'}
    <div class="sb-name">${playerLink(pid)}<small>${g ? esc(g.killer.character) : cold ? '' : '아직 안 함'}</small></div>
    ${!g && cold ? '<div class="sb-skulls sb-cold">콜드 게임</div>' : `<div class="sb-skulls">${skulls}</div>`}
    <b class="sb-k">${k ?? '-'}</b>
  </div>`;
}

// 점수판 순서: 킬러를 한 세트 순서대로, 아직 안 한 사람은 그 뒤에
function teamOrder(m, games, t) {
  const done = games.filter((g) => g.killerTeam === t).sort((a, b) => a.set - b.set).map((g) => g.killer.player);
  return [...done, ...m.teams[t].filter((p) => !done.includes(p))];
}

function matchCard(m, open) {
  const r = matchResult(data, m);
  const teamName = (t) => esc(m.names?.[t] || `${t}팀`);
  const col = (t) => {
    // 세트 순서대로: 이 팀이 킬러였던 게임의 순서로 줄을 세운다
    const rows = teamOrder(m, r.games, t).map((p) => {
      const g = r.games.find((x) => x.killerTeam === t && x.killer.player === p);
      return g ? sbRow(t, p, g) : sbRow(t, p, null, r.cold);
    });
    return `<div class="sb-col sb-${t}${r.winner === t ? ' win' : ''}">
      <div class="sb-title">${teamName(t)}${t === 'A' ? ' <span class="sb-first">선공</span>' : ''}</div>
      ${rows.join('')}
    </div>`;
  };
  const result = !r.complete ? `진행 중 ${r.games.length}/8`
    : r.winner ? `<span class="t${r.winner}">${teamName(r.winner)}</span> 승리` : '무승부';
  const sets = [1, 2, 3, 4].map((s) => {
    const gs = r.games.filter((g) => g.set === s);
    if (!gs.length) return '';
    const simple = gs.every(isSimple);
    return `<section class="set${simple ? ' set-simple' : ''}"><h3>${s}세트</h3>${simple ? `<div class="simple-row">${gs.map(simpleGameView).join('')}</div>` : gs.map((g) => gameView(g, m)).join('')}</section>`;
  }).join('');
  return `<article class="match">
    <header class="match-head">
      <div class="date">${esc(m.date)}</div>
      <div class="sb">
        ${col('A')}
        <div class="sb-mid">
          <div class="sb-score"><b class="${r.winner === 'A' ? 'w' : ''}">${r.score.A}</b><span>vs</span><b class="${r.winner === 'B' ? 'w' : ''}">${r.score.B}</b></div>
          <div class="sb-result">${result}</div>
        </div>
        ${col('B')}
      </div>
    </header>
    <details${open ? ' open' : ''}><summary>게임 ${r.games.length}판 자세히</summary>${sets}</details>
  </article>`;
}

// 킬 수에 따른 게임 속 결과 문구
const KILLER_TITLE = ['엔티티가 굶주린다', '잔혹한 살인마', '잔혹한 살인마', '잔인한 살인마', '무자비한 살인마'];
const SKULL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2C7 2 3.5 5.6 3.5 10.2c0 2.7 1.3 4.6 3 5.8V19c0 .6.4 1 1 1h1.5v-2h1.5v2h3v-2H15v2h1.5c.6 0 1-.4 1-1v-3c1.7-1.2 3-3.1 3-5.8C20.5 5.6 17 2 12 2zm-3.3 11.2a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm6.6 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4z"/></svg>';
const RUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M13.5 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9.8 8.9 7 23h2.1l1.8-8 2.1 2v6h2v-7.5l-2.1-2 .6-3A7.3 7.3 0 0 0 19 13v-2a5 5 0 0 1-4.3-2.4l-1-1.6A2 2 0 0 0 12 6c-.3 0-.5 0-.8.1L6 8.3V13h2V9.6l1.8-.7z"/></svg>';

// 간단 기록 게임: 킬러와 킬 수만 크게
function simpleGameView(g) {
  const k = killsOf(g);
  return `<div class="game-simple kt-${g.killerTeam}">
    ${icon('killers', g.killer.character, 'portrait mid')}
    <div class="gs-info">
      <div class="g-char">${esc(g.killer.character)}</div>
      <div class="g-player"><span class="tag t${g.killerTeam}">${g.killerTeam}팀</span> ${playerLink(g.killer.player)}</div>
    </div>
    <div class="gs-skulls">${[0, 1, 2, 3].map((i) => `<i class="sk${i < k ? ' on' : ''}">${SKULL}</i>`).join('')}</div>
    <div class="gs-kills"><b>${k}</b><span>킬</span></div>
    ${g.killer.perks.length || g.killer.addons.length ? `<div class="gs-loadout">
      ${g.killer.perks.map((n) => icon('killerPerks', n, 'perk')).join('')}
      ${g.killer.addons.length ? '<span class="gs-sep"></span>' + g.killer.addons.map((n) => icon('killerAddons', n, 'square')).join('') : ''}
    </div>` : ''}
  </div>`;
}

function sortedSurvivors(g, m) {
  if (!m) return g.survivors;
  const t = g.killerTeam === 'A' ? 'B' : 'A';
  const order = teamOrder(m, gamesOfMatch(data, m.id), t);
  const idx = (p) => { const i = order.indexOf(p); return i < 0 ? 99 : i; };
  return [...g.survivors].sort((a, b) => idx(a.player) - idx(b.player));
}

function gameView(g, m) {
  const k = killsOf(g);
  const mapEntry = lookup('maps', g.map);
  const [realm, mapName] = g.map.includes(' - ') ? g.map.split(' - ') : ['', g.map];
  return `<div class="game kt-${g.killerTeam}">
    <div class="g-killer">
      <div class="g-portrait">
        ${icon('killers', g.killer.character, 'portrait big')}
        <span class="g-title">${KILLER_TITLE[k] ?? ''}</span>
      </div>
      <div class="g-killer-info">
        <div class="g-char">${esc(g.killer.character)}</div>
        <div class="g-player"><span class="tag t${g.killerTeam}">${g.killerTeam}팀</span> ${playerLink(g.killer.player)}</div>
        ${isSimple(g) ? '' : `<div class="g-loadout">
          <span class="grp">${icons('killerPerks', g.killer.perks, 'perk', 4)}</span>
          <span class="sep"></span>
          <span class="grp">${icons('killerAddons', g.killer.addons, 'square', 2)}</span>
        </div>`}
      </div>
    </div>
    ${isSimple(g)
      ? '<div class="g-survivors g-simple"><p class="muted small">이 게임은 킬 수만 기록되어 있어요. 생존자별 결과와 퍽은 기록이 없습니다.</p></div>'
      : `<div class="g-survivors">${sortedSurvivors(g, m).map((s) => `<div class="g-surv ${s.result}">
      <div class="g-surv-name">${playerLink(s.player)}</div>
      <div class="g-result" title="${RESULT_LABEL[s.result] ?? ''}">${s.result === 'escaped' ? RUN : SKULL}<span>${RESULT_LABEL[s.result] ?? esc(s.result)}</span></div>
      <div class="g-perks">${icons('survivorPerks', s.perks, 'perk', 4)}</div>
      <div class="g-items">${icon('items', s.item, 'square')}${icons('itemAddons', s.addons, 'square small', 2)}</div>
    </div>`).join('')}</div>`}
    <div class="g-map">
      ${mapEntry?.icon ? `<img src="${esc(mapEntry.icon)}" alt="" loading="lazy">` : '<div class="g-map-blank"></div>'}
      <div class="g-map-info">
        <div class="muted small">${m ? esc(m.date) + ' · ' : ''}${g.set}세트</div>
        <div class="g-map-name">${mapName ? esc(mapName) : '<span class="muted">맵 기록 없음</span>'}</div>
        <div class="muted small">${esc(realm)}</div>
      </div>
    </div>
    <div class="g-score"><b>${k}</b><span>킬</span><small>${g.killerTeam}팀 +${k}점</small></div>
  </div>`;
}

// ---------- 플레이어 ----------
function viewPlayers() {
  const rows = data.players.map((p) => ({ p, s: playerStats(data, p.id) })).filter((x) => x.s.matches > 0);
  rows.sort((a, b) => (b.s.winRate ?? -1) - (a.s.winRate ?? -1) || b.s.matches - a.s.matches);
  return `<h1>플레이어 순위</h1>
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
  ${p.steamIds.length ? `<p class="muted small">스팀 아이디: ${p.steamIds.map(esc).join(', ')}</p>` : ''}
  <div class="stat-tiles">
    <div class="tile"><div class="label">승률</div><div class="big">${pct(s.winRate)}</div><div class="muted small">${s.matches}전 ${s.wins}승 ${s.draws}무 ${s.losses}패</div></div>
    <div class="tile"><div class="label">킬러 킬률</div><div class="big">${pct(s.killRate)}</div><div class="muted small">${s.killerGames}판 ${s.kills}킬</div></div>
    <div class="tile"><div class="label">생존자 탈출률</div><div class="big">${pct(s.escapeRate)}</div><div class="muted small">${s.survivorGames}판 ${s.escapes}탈출</div></div>
  </div>
  <h2>사용한 킬러</h2>
  ${killers.length ? `<table><thead><tr><th>킬러</th><th class="n">판</th><th class="n">킬</th><th class="n">킬률</th></tr></thead><tbody>
    ${killers.map(([name, c]) => `<tr><td><div class="with-ico">${icon('killers', name, 'portrait small')}${esc(name)}</div></td><td class="n">${c.games}</td><td class="n">${c.kills}</td><td class="n">${pct(c.kills / (c.games * 4))}</td></tr>`).join('')}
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
  if (!rows.length) return '<p class="muted">아직 퍽이 기록된 게임이 없습니다.</p>';
  return `<div class="scroll"><table class="sortable">
    <thead><tr><th>퍽</th><th class="n">${countLabel}</th><th class="n">채용률</th><th class="n">${rateLabel}</th></tr></thead>
    <tbody>${rows.map((r) => `<tr>
      <td><div class="with-ico">${icon(kind, r.name, 'perk')}<span>${esc(r.name)}</span></div></td>
      <td class="n">${r.uses}</td><td class="n" data-v="${r.pickRate}">${pct(r.pickRate)}</td>
      <td class="n" data-v="${r[rateKey] ?? -1}"><span${low(r.uses)}>${pct(r[rateKey])}</span></td></tr>`).join('')}</tbody>
  </table></div>`;
}

function viewKillerPerks() {
  const rows = killerPerkStats(data);
  const chars = killerCharStats(data);
  return `<h1>킬러</h1>
  <div class="split-col"><section>
  <h2>킬러별 통계</h2>
  ${chars.length ? `<div class="scroll"><table class="sortable">
    <thead><tr><th>킬러</th><th class="n">판수</th><th class="n">픽률</th><th class="n">킬률</th></tr></thead>
    <tbody>${chars.map((r) => `<tr>
      <td><div class="with-ico">${icon('killers', r.name, 'portrait small')}<a href="#/killer/${encodeURIComponent(r.name)}">${esc(r.name)}</a></div></td>
      <td class="n">${r.games}</td><td class="n" data-v="${r.pickRate ?? -1}">${pct(r.pickRate)}</td>
      <td class="n" data-v="${r.killRate ?? -1}"><span${low(r.games)}>${pct(r.killRate)}</span></td></tr>`).join('')}</tbody>
  </table></div>` : '<p class="muted">기록 없음</p>'}
  </section><section>
  <h2>킬러 퍽 통계</h2>
  ${perkTable(rows, 'killerPerks', '킬률', 'killRate', '채용 게임')}
  </section></div>`;
}

// 킬러 한 명 자세히: 큰 초상화 + 요약 + 플레이어별 + 퍽/애드온 채용률·킬률
function useTable(rows, kind, label, shape) {
  if (!rows.length) return `<p class="muted">아직 ${label}이 기록된 게임이 없습니다.</p>`;
  return `<div class="scroll"><table class="sortable">
    <thead><tr><th>${label}</th><th class="n">채용 게임</th><th class="n">채용률</th><th class="n">킬률</th></tr></thead>
    <tbody>${rows.map((r) => `<tr>
      <td><div class="with-ico">${icon(kind, r.name, shape)}<span>${esc(r.name)}</span></div></td>
      <td class="n">${r.uses}</td><td class="n" data-v="${r.pickRate ?? -1}">${pct(r.pickRate)}</td>
      <td class="n" data-v="${r.killRate ?? -1}"><span${low(r.uses)}>${pct(r.killRate)}</span></td></tr>`).join('')}</tbody>
  </table></div>`;
}

function viewKiller(name) {
  const s = killerDetailStats(data, name);
  if (!s.games) return `<p>${esc(name)} 기록이 없습니다. <a href="#/perks/killer">킬러 목록으로</a></p>`;
  const tile = (label, v) => `<div class="tile"><div class="label">${label}</div><div class="big">${v}</div></div>`;
  const simpleNote = s.detailedGames < s.games
    ? `<p class="muted">퍽·애드온 통계는 퍽·애드온이 기록된 ${s.detailedGames}판만 셉니다. (기록 없는 ${s.games - s.detailedGames}판 제외)</p>` : '';
  return `<p><a href="#/perks/killer">← 킬러 목록</a></p>
  <div class="killer-hero">
    ${icon('killers', name, 'portrait hero')}
    <div class="kh-info">
      <h1>${esc(name)}</h1>
      <div class="stat-tiles kh-tiles">
        ${tile('판수', s.games)}${tile('픽률', pct(s.pickRate))}${tile('킬률', pct(s.killRate))}
        ${tile('평균 킬', s.avgKills.toFixed(2))}
      </div>
    </div>
  </div>
  <h2>플레이어별</h2>
  <div class="scroll"><table class="sortable">
    <thead><tr><th>플레이어</th><th class="n">판수</th><th class="n">킬</th><th class="n">킬률</th></tr></thead>
    <tbody>${s.players.map((p) => `<tr><td>${playerLink(p.player)}</td><td class="n">${p.games}</td><td class="n">${p.kills}</td>
      <td class="n">${pct(p.kills / (p.games * 4))}</td></tr>`).join('')}</tbody>
  </table></div>
  <h2>애드온</h2>${simpleNote}
  ${useTable(s.addons, 'killerAddons', '애드온', 'square')}
  <h2>퍽</h2>
  ${useTable(s.perks, 'killerPerks', '퍽', 'perk')}`;
}

function viewSurvivorPerks() {
  const rows = survivorPerkStats(data);
  return `<h1>생존자</h1>
  <h2>생존자 퍽 통계</h2>
  ${perkTable(rows, 'survivorPerks', '생존률', 'escapeRate', '채용 수')}`;
}

// ---------- 레이팅(임시) ----------
const diff = (r) => { const d = Math.round(r - RATING_BASE); return d > 0 ? `<small class="up">+${d}</small>` : d < 0 ? `<small class="down">${d}</small>` : ''; };

function viewRating() {
  const r = ratings(data);
  if (!r.survivors.length) return '<h1>레이팅(임시)</h1><p class="muted">아직 기록된 게임이 없습니다.</p>';
  const lowBoth = (o) => low(Math.min(o.survivorGames, o.killerGames * 4));
  return `<h1>레이팅(임시)</h1>
  <section class="rating">
  <h2>종합 점수 <small class="muted h-note">킬러 ${Math.round(KILLER_WEIGHT * 10)} : 생존자 ${Math.round((1 - KILLER_WEIGHT) * 10)}</small></h2>
  <div class="scroll"><table class="sortable">
    <thead><tr><th class="n">#</th><th>이름</th><th class="n">종합</th><th class="n">생존자</th><th class="n">킬러</th><th class="n">생존자 판</th><th class="n">킬러 판</th></tr></thead>
    <tbody>${r.overall.map((o, i) => `<tr>
      <td class="n">${i + 1}</td><td>${playerLink(o.player)}</td>
      <td class="n" data-v="${o.rating}"><span${lowBoth(o)}><b>${Math.round(o.rating)}</b> ${diff(o.rating)}</span></td>
      <td class="n" data-v="${o.survivor}">${Math.round(o.survivor)}</td><td class="n" data-v="${o.killer}">${Math.round(o.killer)}</td>
      <td class="n">${o.recentSurvivorGames}</td><td class="n">${o.killerGames}</td></tr>`).join('')}</tbody>
  </table></div>
  </section>
  <div class="split-col rating"><section>
  <h2>생존자 점수</h2>
  <div class="scroll"><table class="sortable">
    <thead><tr><th class="n">#</th><th>이름</th><th class="n">점수</th><th class="n">판수</th><th class="n">탈출률</th><th class="n">받은 추천</th></tr></thead>
    <tbody>${r.survivors.map((s, i) => `<tr>
      <td class="n">${i + 1}</td><td>${playerLink(s.player)}</td>
      <td class="n" data-v="${s.rating}"><span${low(s.games)}><b>${Math.round(s.rating)}</b> ${diff(s.rating)}</span></td>
      <td class="n">${s.recentGames}</td>
      <td class="n" data-v="${s.soloGames ? s.escapes / s.soloGames : -1}">${s.soloGames ? pct(s.escapes / s.soloGames) : '-'}</td>
      <td class="n" data-v="${s.voteGames ? s.votes : -1}">${s.voteGames ? s.votes : '-'}</td></tr>`).join('')}</tbody>
  </table></div>
  </section><section>
  <h2>킬러 점수</h2>
  <div class="scroll"><table class="sortable">
    <thead><tr><th class="n">#</th><th>이름</th><th class="n">점수</th><th class="n">판수</th><th class="n">평균 킬</th></tr></thead>
    <tbody>${r.killers.map((k, i) => `<tr>
      <td class="n">${i + 1}</td><td>${playerLink(k.player)}</td>
      <td class="n" data-v="${k.rating}"><span${low(k.games)}><b>${Math.round(k.rating)}</b> ${diff(k.rating)}</span></td>
      <td class="n">${k.games}</td><td class="n">${k.avgKills.toFixed(2)}</td></tr>`).join('')}</tbody>
  </table></div>
  </section></div>
  <details class="rating-adj"><summary>킬러 종류 보정</summary>
  <div class="scroll"><table class="sortable">
    <thead><tr><th>킬러</th><th class="n">티어</th><th class="n">보정</th><th class="n">예상 킬</th></tr></thead>
    <tbody>${r.characters.map((c) => `<tr>
      <td><div class="with-ico">${icon('killers', c.name, 'portrait small')}<a href="#/killer/${encodeURIComponent(c.name)}">${esc(c.name)}</a></div></td>
      <td class="n" data-v="${-c.base}">${c.tier}</td>
      <td class="n" data-v="${c.adj}"><span${low(c.games)}>${c.adj >= 0.5 ? '+' : ''}${Math.round(c.adj)}</span></td>
      <td class="n" data-v="${c.expectedKills}">${c.expectedKills.toFixed(1)}</td></tr>`).join('')}</tbody>
  </table></div>
  </details>`;
}

// ---------- 킬러 티어 ----------
// 우리 티어표(killer-tiers.js) + 레이팅이 쓰는 킬러 종류 보정값.
// 보정값은 티어 기본값(티어표 점수 × TIER_SCALE)에서 출발해 내전 기록에 따라 바뀐다. 페이지를 열 때마다 새로 계산하니 기록이 늘면 바로 반영된다.
function viewTiers(detail = false) {
  const live = Object.fromEntries(ratings(data).characters.map((c) => [c.name, c]));
  const order = Object.keys(KILLER_TIERS); // SS → F
  const baseOf = (t) => TIER_SCALE * TIER_VALUE[t];
  // 출발 티어: 우리 티어표. 표에 없는 킬러는 C.
  const start = {};
  for (const [t, names] of Object.entries(KILLER_TIERS)) for (const n of names) start[n] = t;
  for (const n of Object.keys(live)) start[n] ??= tierOf(n);
  // 자동 이동: 보정값이 옆 티어의 기본값까지 가면(같거나 넘으면) 그 티어로 옮긴다. 조금 움직인 건 그대로 둔다.
  const placed = (name) => {
    const t0 = start[name], v = live[name]?.adj;
    if (v == null) return t0;
    const b0 = baseOf(t0);
    if (v > b0) return order.filter((t) => baseOf(t) > b0 && baseOf(t) <= v + 1e-9)[0] ?? t0; // 가장 높이 닿은 티어
    if (v < b0) return order.filter((t) => baseOf(t) < b0 && baseOf(t) >= v - 1e-9).at(-1) ?? t0; // 가장 낮게 닿은 티어
    return t0;
  };
  const rows = Object.fromEntries(order.map((t) => [t, []]));
  for (const name of Object.keys(start)) rows[placed(name)].push(name);
  const sign = (v) => (Math.round(v) > 0 ? '+' : '') + Math.round(v);
  const html = order.map((t) => {
    const base = baseOf(t);
    const cards = rows[t]
      .map((name) => ({ name, c: live[name], v: live[name]?.adj ?? base }))
      .sort((a, b) => b.v - a.v || (b.c?.games ?? 0) - (a.c?.games ?? 0))
      .map(({ name, c, v }) => {
        const from = start[name];
        const moved = from !== t ? `<small class="tier-moved ${order.indexOf(t) < order.indexOf(from) ? 'up' : 'down'}">${order.indexOf(t) < order.indexOf(from) ? '▲' : '▼'} ${esc(from)}에서</small>` : '';
        const d = Math.round(v - baseOf(from));
        const move = c ? (d > 0 ? `<small class="up">▲${d}</small>` : d < 0 ? `<small class="down">▼${-d}</small>` : '<small class="muted">-</small>') : '';
        if (!detail) return `<a class="tier-card compact" href="#/killer/${encodeURIComponent(name)}" title="${esc(name)}">${icon('killers', name, 'portrait mid')}</a>`;
        return `<a class="tier-card${c ? '' : ' unplayed'}" href="#/killer/${encodeURIComponent(name)}" title="${esc(name)}${c ? ` · ${c.games}판 · 예상 ${c.expectedKills.toFixed(1)}킬` : ' · 아직 기록 없음'}">
          ${icon('killers', name, 'portrait mid')}
          <span class="tier-name">${esc(name)}</span>
          <span class="tier-val"><b>${sign(v)}</b> ${move}</span>
          ${moved || `<span class="tier-games muted">${c ? `${c.games}판` : '기록 없음'}</span>`}</a>`;
      }).join('');
    return `<div class="tier-row"><div class="tier-label t-${t.replace('+', 'p')}"><b>${esc(t)}</b>${detail ? `<small>${sign(base)}</small>` : ''}</div><div class="tier-cards">${cards}</div></div>`;
  }).join('');
  const toggle = `<a class="tier-toggle" href="${detail ? '#/tiers' : '#/tiers/detail'}">${detail ? '간단히 보기' : '자세히 보기'}</a>`;
  if (!detail) return `<div class="tier-head"><h1>킬러 티어</h1>${toggle}</div><section class="tiers">${html}</section>`;
  return `<div class="tier-head"><h1>킬러 티어</h1>${toggle}</div>
  <p class="muted tier-note">숫자는 레이팅에 쓰는 킬러 보정값이에요. 우리 티어표의 기본값(왼쪽)에서 출발해 내전 기록에 따라 바뀌고, ▲▼는 원래 티어 기본값과의 차이예요. 보정값이 옆 티어의 기본값까지 가면 그 티어로 자동으로 옮겨져요.</p>
  <section class="tiers">${html}</section>`;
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
