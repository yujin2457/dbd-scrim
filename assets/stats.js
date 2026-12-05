// 통계 계산. 저장된 값은 생존자별 결과뿐이고, 킬 수·점수·승패는 여기서 계산한다.
// 정의는 계획서의 "통계 계산 정의"를 따른다.

export const SURVIVORS_PER_GAME = 4;

export const isEscaped = (s) => s.result === 'escaped';
// 간단 기록: 생존자별 결과 없이 킬 수(kills)만 있는 게임 (예: 외부 점수판만 남은 내전)
export const isSimple = (game) => game.survivors.length === 0;
export const killsOf = (game) => (isSimple(game) ? game.kills ?? 0 : game.survivors.filter((s) => !isEscaped(s)).length);

// 빠진 칸을 기본값으로 채운다 (간단 기록은 맵·퍽·생존자가 없을 수 있음)
export function normalize(data) {
  for (const g of data.games) {
    g.map ??= '';
    g.survivors ??= [];
    g.killer.perks ??= [];
    g.killer.addons ??= [];
    g.killer.offering ??= '';
  }
  return data;
}
// 킬러 퍽·애드온이 기록된 게임 (간단 기록이라도 퍽·애드온만 따로 적을 수 있음)
export const hasKillerLoadout = (game) => game.killer.perks.length > 0 || game.killer.addons.length > 0;
export const escapesOf = (game) => game.survivors.filter(isEscaped).length;

export const rate = (num, den) => (den > 0 ? num / den : null);

export function gamesOfMatch(data, matchId) {
  return data.games
    .filter((g) => g.match === matchId)
    .sort((a, b) => a.set - b.set || a.killerTeam.localeCompare(b.killerTeam));
}

// 내전 결과: 팀 점수 = 그 팀 킬러들이 잡은 킬 합계
export function matchResult(data, match) {
  const games = gamesOfMatch(data, match.id);
  const score = { A: 0, B: 0 };
  for (const g of games) score[g.killerTeam] += killsOf(g);
  const winner = score.A > score.B ? 'A' : score.B > score.A ? 'B' : null;
  return { games, score, winner, complete: games.length === 8 || !!match.cold, cold: !!match.cold && games.length < 8 };
}

export function teamOf(match, playerId) {
  if (match.teams.A.includes(playerId)) return 'A';
  if (match.teams.B.includes(playerId)) return 'B';
  return null;
}

// 플레이어별 통계
export function playerStats(data, playerId) {
  const s = {
    matches: 0, wins: 0, draws: 0, losses: 0,
    killerGames: 0, kills: 0,
    survivorGames: 0, escapes: 0,
    byKiller: {}, killerPerks: {}, survivorPerks: {},
  };
  for (const m of data.matches) {
    const team = teamOf(m, playerId);
    if (!team) continue;
    const r = matchResult(data, m);
    s.matches++;
    if (!r.winner) s.draws++;
    else if (r.winner === team) s.wins++;
    else s.losses++;
  }
  for (const g of data.games) {
    if (g.killer.player === playerId) {
      const k = killsOf(g);
      s.killerGames++;
      s.kills += k;
      const c = (s.byKiller[g.killer.character] ??= { games: 0, kills: 0 });
      c.games++;
      c.kills += k;
      for (const p of g.killer.perks) s.killerPerks[p] = (s.killerPerks[p] ?? 0) + 1;
    }
    for (const sv of g.survivors) {
      if (sv.player !== playerId) continue;
      s.survivorGames++;
      if (isEscaped(sv)) s.escapes++;
      for (const p of sv.perks) s.survivorPerks[p] = (s.survivorPerks[p] ?? 0) + 1;
    }
  }
  s.winRate = rate(s.wins, s.wins + s.losses); // 무승부는 승률 계산에서 뺀다
  s.killRate = rate(s.kills, s.killerGames * SURVIVORS_PER_GAME);
  s.escapeRate = rate(s.escapes, s.survivorGames);
  return s;
}

// 킬러 퍽: 채용률 = 낀 게임 수 / 전체 게임 수, 킬률 = 낀 게임 킬 합 / (낀 게임 수 × 4)
export function killerPerkStats(data) {
  const total = data.games.filter(hasKillerLoadout).length;
  const map = {};
  for (const g of data.games) {
    const k = killsOf(g);
    for (const p of g.killer.perks) {
      const e = (map[p] ??= { name: p, uses: 0, kills: 0 });
      e.uses++;
      e.kills += k;
    }
  }
  return Object.values(map)
    .map((e) => ({ ...e, pickRate: rate(e.uses, total), killRate: rate(e.kills, e.uses * SURVIVORS_PER_GAME) }))
    .sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name, 'ko'));
}

// 생존자 퍽: 채용률 = 낀 생존자 수 / 전체 생존자 수, 생존률 = 낀 생존자 중 탈출 / 낀 생존자 수
export function survivorPerkStats(data) {
  const total = data.games.filter((g) => !isSimple(g)).length * SURVIVORS_PER_GAME;
  const map = {};
  for (const g of data.games) {
    for (const sv of g.survivors) {
      for (const p of sv.perks) {
        const e = (map[p] ??= { name: p, uses: 0, escapes: 0 });
        e.uses++;
        if (isEscaped(sv)) e.escapes++;
      }
    }
  }
  return Object.values(map)
    .map((e) => ({ ...e, pickRate: rate(e.uses, total), escapeRate: rate(e.escapes, e.uses) }))
    .sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name, 'ko'));
}

// 킬러별: 픽률 = 그 킬러 게임 수 / 전체 게임 수, 킬률 = 킬 합 / (게임 수 × 4). 간단 기록 포함
export function killerCharStats(data) {
  const total = data.games.length;
  const map = {};
  for (const g of data.games) {
    const e = (map[g.killer.character] ??= { name: g.killer.character, games: 0, kills: 0 });
    e.games++;
    e.kills += killsOf(g);
  }
  return Object.values(map)
    .map((e) => ({ ...e, pickRate: rate(e.games, total), killRate: rate(e.kills, e.games * SURVIVORS_PER_GAME) }))
    .sort((a, b) => b.games - a.games || a.name.localeCompare(b.name, 'ko'));
}

// 킬러 한 명의 자세한 통계 (퍽·애드온은 결과창으로 기록한 게임만)
export function killerDetailStats(data, name) {
  const all = data.games.filter((g) => g.killer.character === name);
  const detailed = all.filter(hasKillerLoadout);
  const kills = all.reduce((s, g) => s + killsOf(g), 0);
  const byPlayer = {};
  for (const g of all) {
    const e = (byPlayer[g.killer.player] ??= { player: g.killer.player, games: 0, kills: 0 });
    e.games++; e.kills += killsOf(g);
  }
  const table = (key) => {
    const map = {};
    for (const g of detailed) {
      for (const n of new Set(g.killer[key])) {
        const e = (map[n] ??= { name: n, uses: 0, kills: 0 });
        e.uses++; e.kills += killsOf(g);
      }
    }
    return Object.values(map)
      .map((e) => ({ ...e, pickRate: rate(e.uses, detailed.length), killRate: rate(e.kills, e.uses * SURVIVORS_PER_GAME) }))
      .sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name, 'ko'));
  };
  return {
    name, games: all.length, detailedGames: detailed.length, kills,
    pickRate: rate(all.length, data.games.length),
    killRate: rate(kills, all.length * SURVIVORS_PER_GAME),
    avgKills: rate(kills, all.length),
    players: Object.values(byPlayer).sort((a, b) => b.games - a.games),
    perks: table('perks'),
    addons: table('addons'),
  };
}
