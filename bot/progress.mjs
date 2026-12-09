// 패널 아래에 붙이는 내전 진행 상황 그림 (PNG).
// 세트별 킬러, 판 상태(끝남·투표 중·지금 판·예정), 킬러가 입력한 킬 수와 팀 점수만 보여 준다. 추천 표는 안 넣는다.

import { existsSync } from 'node:fs';
import { GAME_COUNT, gameInfo, coldStatus } from './poll.mjs';

// 콜드 위기 문구 (2026-12-09 사용자: "B팀이 이번 경기에서 3킬 이상 해야 합니다"처럼 쉽게)
// low: 지금 판 킬러 팀이 kills킬 이하면 상대 콜드승 → (kills+1)킬 이상 해야 함
// high: 지금 판 킬러 팀이 kills킬 이상이면 콜드승
const atLeast = (n) => (n === 4 ? '4킬' : `${n}킬 이상`);
const killKey = (t) => (t.low ? `${atLeast(t.kills + 1)} 필요` : `${atLeast(t.kills)}이면 콜드승`);
const teamName = (team) => (team === 'A' ? '선공 팀' : '후공 팀');
const threatLine = (t) => {
  const killerTeam = t.low ? (t.team === 'A' ? 'B' : 'A') : t.team;
  return t.low
    ? `${teamName(killerTeam)}이 이번 경기에서 ${atLeast(t.kills + 1)} 해야 합니다`
    : `${teamName(killerTeam)}이 이번 경기에서 ${atLeast(t.kills)} 하면 콜드승입니다`;
};

let canvasLib = null;
let FONT = 'sans-serif';

async function load() {
  if (canvasLib) return canvasLib;
  canvasLib = await import('@napi-rs/canvas');
  // 한글 글꼴: Windows 맑은 고딕 → macOS → 리눅스 순서로 찾는다
  const candidates = [
    ['C:\\Windows\\Fonts\\malgunbd.ttf', 'KR Bold'],
    ['C:\\Windows\\Fonts\\malgun.ttf', 'KR'],
    ['/System/Library/Fonts/AppleSDGothicNeo.ttc', 'KR'],
    ['/usr/share/fonts/truetype/nanum/NanumGothic.ttf', 'KR'],
    ['/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', 'KR'],
  ];
  for (const [path, family] of candidates) {
    if (existsSync(path)) canvasLib.GlobalFonts.registerFromPath(path, family);
  }
  const fams = canvasLib.GlobalFonts.families.map((f) => f.family);
  if (fams.includes('KR')) FONT = 'KR';
  return canvasLib;
}

const COLOR = {
  bg: '#1e1f22',
  card: '#2b2d31',
  text: '#f2f3f5',
  sub: '#949ba4',
  A: '#4f8cff', // 선공 팀
  B: '#ff8a3d', // 후공 팀
  live: '#23a55a',
  vote: '#f0b232',
  skull: '#ed4245',
  cold: '#ff6b2c',
};

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * @param {import('./poll.mjs').Scrim & {pending?: boolean, confirm?: object}} scrim
 * @param {Set<number>} started 시작한 판 번호
 * @param {number} next 지금 판 번호 (-1 이면 다 함)
 * @returns {Promise<Buffer|null>}
 */
export async function renderProgress(scrim, started, next) {
  let lib;
  try {
    lib = await load();
  } catch (e) {
    console.error('진행 그림을 못 그려요 (npm install 을 다시 해 주세요):', e.message);
    return null;
  }
  const W = 960, rowH = 96, top = 172, H = top + rowH * 4 + 40;
  const canvas = lib.createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const font = (size, bold) => `${bold && FONT === 'KR' ? 'bold ' : ''}${size}px "${FONT}"`;

  ctx.fillStyle = COLOR.bg;
  ctx.fillRect(0, 0, W, H);

  // 점수: 킬러가 입력한 킬 수 합
  const score = { A: 0, B: 0 };
  let unknown = 0;
  for (const [k, g] of scrim.games) {
    const team = gameInfo(k).side === '선공' ? 'A' : 'B';
    if (g.kills !== undefined) score[team] += g.kills;
    else unknown++;
  }

  // 머리말
  ctx.fillStyle = COLOR.text;
  ctx.font = font(30, true);
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(`${scrim.date} 내전`, 32, 52);
  ctx.font = font(18);
  ctx.fillStyle = COLOR.sub;
  const done = [...scrim.games.values()].filter((g) => g.closed).length;
  ctx.fillText(scrim.pending ? '참여 확인 중' : `${done}/${GAME_COUNT}판 끝${next === -1 ? '' : ''}`, 32, 82);

  // 가운데 큰 점수
  ctx.textAlign = 'center';
  ctx.font = font(54, true);
  ctx.fillStyle = COLOR.A;
  ctx.fillText(String(score.A), W / 2 + 120, 66);
  ctx.fillStyle = COLOR.sub;
  ctx.fillText(':', W / 2 + 180, 62);
  ctx.fillStyle = COLOR.B;
  ctx.fillText(String(score.B), W / 2 + 240, 66);
  ctx.font = font(16);
  ctx.fillStyle = COLOR.A;
  ctx.fillText('선공 팀', W / 2 + 120, 90);
  ctx.fillStyle = COLOR.B;
  ctx.fillText('후공 팀', W / 2 + 240, 90);
  ctx.textAlign = 'left';
  if (unknown) {
    ctx.font = font(13);
    ctx.fillStyle = COLOR.sub;
    ctx.textAlign = 'right';
    ctx.fillText('킬러가 입력한 킬 기준', W - 32, 90);
    ctx.textAlign = 'left';
  }

  // 콜드 게임 위기 / 확정
  const cold = scrim.pending ? null : coldStatus(scrim.games, next);
  if (cold) {
    ctx.font = font(18, true);
    ctx.fillStyle = COLOR.cold;
    if (cold.decided) {
      ctx.fillText(`콜드 게임 · ${cold.decided === 'A' ? '선공' : '후공'} 팀 승리 확정`, 32, 120);
    } else {
      ctx.fillText(`콜드 게임 위기 · ${cold.threats.map(threatLine).join(' / ')}.`, 32, 120, W - 64);
    }
  }
  const threatGame = cold?.threats?.[0]?.game ?? -1;

  // 열 제목
  const colX = { A: 120, B: 540 }, colW = 400;
  ctx.font = font(17, true);
  for (const t of ['A', 'B']) {
    ctx.fillStyle = COLOR[t];
    const team = t === 'A' ? scrim.first : scrim.second;
    ctx.fillText(`${t === 'A' ? '선공' : '후공'} 팀 · ${team.map((p) => p.name).join(', ')}`, colX[t], top - 22, colW);
  }

  for (let set = 1; set <= 4; set++) {
    const y = top + (set - 1) * rowH;
    ctx.fillStyle = COLOR.sub;
    ctx.font = font(20, true);
    ctx.fillText(`${set}세트`, 32, y + rowH / 2 + 4);

    for (const t of ['A', 'B']) {
      const k = (set - 1) * 2 + (t === 'A' ? 0 : 1);
      const g = scrim.games.get(k);
      const killer = (t === 'A' ? scrim.first : scrim.second)[set - 1];
      const x = colX[t], cy = y + 8, ch = rowH - 16;
      const isNext = !scrim.pending && k === next;
      const isStarted = started.has(k);

      roundRect(ctx, x, cy, colW, ch, 12);
      ctx.fillStyle = COLOR.card;
      ctx.fill();
      // 왼쪽 팀 색 띠
      ctx.save();
      roundRect(ctx, x, cy, colW, ch, 12);
      ctx.clip();
      ctx.fillStyle = COLOR[t];
      ctx.globalAlpha = isStarted || isNext ? 1 : 0.35;
      ctx.fillRect(x, cy, 8, ch);
      ctx.restore();
      if (isNext) {
        roundRect(ctx, x, cy, colW, ch, 12);
        ctx.strokeStyle = k === threatGame ? COLOR.cold : COLOR.live;
        ctx.lineWidth = 3;
        ctx.stroke();
      }

      ctx.globalAlpha = isStarted || isNext ? 1 : 0.55;
      ctx.fillStyle = COLOR.sub;
      ctx.font = font(14);
      // 킬러가 DM에서 고른 킬러 종류 (안 골랐으면 '킬러')
      ctx.fillText(g?.character ?? '킬러', x + 24, cy + 28, 200);
      ctx.fillStyle = COLOR.text;
      ctx.font = font(24, true);
      ctx.fillText(killer.name, x + 24, cy + 58, 200);

      // 오른쪽 상태
      const rx = x + colW - 20;
      ctx.textAlign = 'right';
      if (g && g.kills !== undefined) {
        // 해골 4칸 (잡은 만큼 빨강)
        for (let s = 0; s < 4; s++) {
          ctx.beginPath();
          ctx.arc(rx - 150 + s * 28, cy + 46, 10, 0, Math.PI * 2);
          if (s < g.kills) {
            ctx.fillStyle = COLOR.skull;
            ctx.fill();
          } else {
            ctx.strokeStyle = COLOR.sub;
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        }
        ctx.fillStyle = COLOR.text;
        ctx.font = font(26, true);
        ctx.fillText(`${g.kills}킬`, rx, cy + 56);
        if (!g.closed) {
          ctx.fillStyle = COLOR.vote;
          ctx.font = font(13);
          ctx.fillText(`투표 중 ${g.answered}/5`, rx, cy + 22);
        }
      } else if (g) {
        ctx.fillStyle = g.closed ? COLOR.sub : COLOR.vote;
        ctx.font = font(20, true);
        ctx.fillText(g.closed ? '끝 (킬 미입력)' : `투표 중 ${g.answered}/5`, rx, cy + 52);
      } else if (isNext) {
        ctx.fillStyle = COLOR.live;
        ctx.font = font(20, true);
        ctx.fillText('▶ 지금 판', rx, cy + 52);
        if (k === threatGame) {
          ctx.fillStyle = COLOR.cold;
          ctx.font = font(15, true);
          ctx.fillText(`콜드 게임 위기 · ${cold.threats.map(killKey).join(' / ')}`, rx, cy + 24);
        }
      } else {
        ctx.fillStyle = COLOR.sub;
        ctx.font = font(18);
        ctx.fillText(scrim.pending ? '참여 확인 중' : '예정', rx, cy + 52);
      }
      ctx.textAlign = 'left';
      ctx.globalAlpha = 1;
    }
  }

  ctx.fillStyle = COLOR.sub;
  ctx.font = font(13);
  ctx.fillText('추천 투표 결과는 공개하지 않아요.', 32, H - 16);
  return canvas.toBuffer('image/png');
}
