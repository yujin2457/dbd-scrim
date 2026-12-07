import { normalize } from './stats.js';

// 기록 전에 돌리는 검사 규칙. 문제 목록(문자열 배열)을 돌려준다. 비어 있으면 통과.

const RESULTS = new Set(['escaped', 'sacrificed', 'killed']);

export function validate(data) {
  normalize(data);
  const errs = [];
  const players = new Map(data.players.map((p) => [p.id, p]));
  const steamSeen = new Map();
  for (const p of data.players) {
    for (const sid of p.steamIds) {
      if (steamSeen.has(sid)) errs.push(`스팀 아이디 "${sid}"가 ${steamSeen.get(sid)}와 ${p.id}에 중복`);
      steamSeen.set(sid, p.id);
    }
  }

  const matchIds = new Set();
  for (const m of data.matches) {
    if (matchIds.has(m.id)) errs.push(`내전 id 중복: ${m.id}`);
    matchIds.add(m.id);
    const all = [...m.teams.A, ...m.teams.B];
    if (m.teams.A.length !== 4 || m.teams.B.length !== 4) errs.push(`${m.id}: 팀은 4명씩이어야 함`);
    if (new Set(all).size !== all.length) errs.push(`${m.id}: 한 플레이어가 두 번 들어 있음`);
    for (const id of all) if (!players.has(id)) errs.push(`${m.id}: 명단에 없는 플레이어 ${id}`);
  }

  const byMatch = {};
  for (const g of data.games) {
    const where = `${g.match} ${g.set}세트 ${g.killerTeam}팀 킬러`;
    const m = data.matches.find((x) => x.id === g.match);
    if (!m) { errs.push(`${where}: 없는 내전`); continue; }
    if (!(g.set >= 1 && g.set <= 4)) errs.push(`${where}: 세트 번호는 1~4`);
    if (!['A', 'B'].includes(g.killerTeam)) errs.push(`${where}: 킬러 팀은 A 또는 B`);
    const killerTeam = m.teams[g.killerTeam] ?? [];
    const survTeam = m.teams[g.killerTeam === 'A' ? 'B' : 'A'] ?? [];
    if (!killerTeam.includes(g.killer.player)) errs.push(`${where}: 킬러 담당자가 킬러 팀 멤버가 아님`);
    checkLoadout(errs, where + ' 킬러', g.killer.perks, g.killer.addons);
    if (g.gensLeft != null && !(Number.isInteger(g.gensLeft) && g.gensLeft >= 0 && g.gensLeft <= 5)) errs.push(`${where}: 남은 발전기(gensLeft)는 0~5`);
    if (g.survivors.length === 0) {
      // 간단 기록: 킬 수만 있음
      if (!(Number.isInteger(g.kills) && g.kills >= 0 && g.kills <= 4)) errs.push(`${where}: 간단 기록은 킬 수(kills) 0~4가 필요함`);
    } else if (g.survivors.length !== 4) errs.push(`${where}: 생존자는 4명이어야 함`);
    const sp = g.survivors.map((s) => s.player);
    if (new Set(sp).size !== sp.length) errs.push(`${where}: 생존자 중복`);
    for (const s of g.survivors) {
      if (!survTeam.includes(s.player)) errs.push(`${where}: 생존자 ${s.player}가 상대 팀 멤버가 아님`);
      if (!RESULTS.has(s.result)) errs.push(`${where}: 생존자 ${s.player} 결과 값 "${s.result}"`);
      if (s.score != null && !(Number.isInteger(s.score) && s.score >= 0)) errs.push(`${where}: 생존자 ${s.player} 점수(score)는 0 이상 정수`);
      if (s.votes != null && !(Number.isInteger(s.votes) && s.votes >= 0 && s.votes <= 3)) errs.push(`${where}: 생존자 ${s.player} 추천 표(votes)는 0~3`);
      if (s.emblems != null && !['objective', 'altruism', 'boldness'].every((k) => Number.isInteger(s.emblems[k]) && s.emblems[k] >= 0 && s.emblems[k] <= 4)) errs.push(`${where}: 생존자 ${s.player} 엠블럼(emblems)은 빛의 인도자(objective)·자애로움(altruism)·도망자(boldness) 각각 0~4`);
      checkLoadout(errs, `${where} 생존자 ${s.player}`, s.perks, s.addons);
    }
    if (g.survivors.some((s) => s.votes != null)) {
      const total = g.survivors.reduce((a, s) => a + (s.votes ?? 0), 0);
      if (!g.survivors.every((s) => s.votes != null) || total !== 4) errs.push(`${where}: 추천 표는 4명 모두 적고 합이 4여야 함 (지금 ${total})`);
    }
    const key = `${g.match}|${g.set}|${g.killerTeam}`;
    if (byMatch[key]) errs.push(`${where}: 같은 세트·팀 킬러 게임이 두 개`);
    byMatch[key] = true;
  }

  // 팀원마다 내전에서 킬러는 정확히 한 번(미완성 내전은 중복만 검사)
  for (const m of data.matches) {
    const count = {};
    for (const g of data.games.filter((x) => x.match === m.id)) count[g.killer.player] = (count[g.killer.player] ?? 0) + 1;
    for (const [pid, n] of Object.entries(count)) if (n > 1) errs.push(`${m.id}: ${pid}가 킬러를 ${n}번 함`);
  }
  return errs;
}

function checkLoadout(errs, where, perks, addons) {
  if (perks.length > 4) errs.push(`${where}: 퍽이 4개 초과`);
  if (new Set(perks).size !== perks.length) errs.push(`${where}: 퍽 중복`);
  if (addons.length > 2) errs.push(`${where}: 애드온이 2개 초과`);
}
