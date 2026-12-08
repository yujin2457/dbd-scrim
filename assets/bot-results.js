// 디스코드 투표 봇이 올린 결과(data/bot-results.enc.json)를 기록 데이터에 합친다.
// 봇 파일은 따로 암호화돼 있고, 사이트가 열릴 때 같은 비밀번호로 풀어 여기서 합친다.
//
// 봇 결과 한 판: { date, set, side: '선공'|'후공', killer, survivors: [{ player, votes }], kills, gensLeft, map }
// - 선공 = A팀 킬러, 후공 = B팀 킬러 (선공 팀 = A).
// - 기록 데이터에 이미 적힌 값이 있으면 그쪽을 따른다 (Claude가 고친 값이 우선).
// - 추천 표는 4명이 다 투표했고(합 4) 기록의 생존자 4명과 사람이 맞을 때만 넣는다.
// - 그 판이 아직 기록되지 않았으면 아무것도 안 하고, 나중에 기록되면 그때 합쳐진다.

export function mergeBotResults(data, bot) {
  const applied = [];
  for (const e of bot?.games ?? []) {
    const killerTeam = e.side === '선공' ? 'A' : e.side === '후공' ? 'B' : null;
    if (!killerTeam) continue;
    const matches = data.matches.filter((m) => m.date === e.date);
    const games = data.games.filter(
      (g) => matches.some((m) => m.id === g.match) && g.set === e.set && g.killerTeam === killerTeam);
    // 같은 날 내전이 둘 이상이면 킬러가 같은 판만
    const g = games.length === 1 ? games[0] : games.find((x) => x.killer.player === e.killer);
    if (!g) continue;

    if (g.gensLeft == null && Number.isInteger(e.gensLeft) && e.gensLeft >= 0 && e.gensLeft <= 5) {
      g.gensLeft = e.gensLeft;
      applied.push(`${g.match} ${g.set}세트 ${killerTeam}: 남은 발전기`);
    }

    // 맵: 킬러가 봇 DM에서 고른 것. 기록에 맵이 비어 있을 때만 채운다.
    if (!g.map && typeof e.map === 'string' && e.map) {
      g.map = e.map;
      applied.push(`${g.match} ${g.set}세트 ${killerTeam}: 맵`);
    }

    const votes = new Map((e.survivors ?? []).filter((s) => s.player).map((s) => [s.player, s.votes]));
    const total = [...votes.values()].reduce((a, n) => a + (Number.isInteger(n) ? n : 0), 0);
    const fits =
      g.survivors.length === 4 &&
      votes.size === 4 &&
      total === 4 &&
      g.survivors.every((s) => votes.has(s.player) && s.votes == null);
    if (fits) {
      for (const s of g.survivors) s.votes = votes.get(s.player);
      applied.push(`${g.match} ${g.set}세트 ${killerTeam}: 추천 표`);
    }
  }
  return applied;
}
