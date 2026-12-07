// 사이트 자동 기록: 내전 종료 버튼을 누르면 그날 결과를 암호화해서 GitHub의 data/bot-results.enc.json 에 올린다.
// 사이트는 열릴 때 같은 비밀번호로 이 파일을 풀어 기록에 합친다(assets/bot-results.js).
// .env 에 DBD_SCRIM_PASSWORD(사이트 비밀번호)와 GITHUB_TOKEN(이 저장소 Contents 쓰기 권한)이 있어야 켜진다.

import { decryptJson, encryptJson } from '../assets/crypto.js';

const REPO = process.env.GITHUB_REPO || 'yujin2457/dbd-scrim';
const BRANCH = 'main';
const RESULTS = 'data/bot-results.enc.json';
const { DBD_SCRIM_PASSWORD: PW, GITHUB_TOKEN: TOKEN } = process.env;

export const siteEnabled = () => Boolean(PW && TOKEN);

async function gh(path, init = {}) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${TOKEN}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'dbd-scrim-vote-bot',
      ...(init.headers ?? {}),
    },
  });
  return res;
}

async function getJsonFile(path) {
  const res = await gh(`${path}?ref=${BRANCH}`);
  if (res.status === 404) return { sha: undefined, json: null };
  if (!res.ok) throw new Error(`GitHub ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = await res.json();
  return { sha: body.sha, json: JSON.parse(Buffer.from(body.content, 'base64').toString('utf8')) };
}

/** 사이트 명단 [{id: 'p01', name: '손요한'}] */
export async function loadRoster() {
  const { json } = await getJsonFile('data/site-data.enc.json');
  if (!json) throw new Error('사이트 데이터 파일을 못 찾았어요');
  const data = await decryptJson(json, PW);
  return data.players.map((p) => ({ id: p.id, name: p.name }));
}

/** 여러 판 결과를 한 번에 올린다. 같은 날·세트·선후공이 이미 있으면 바꾼다. */
export async function uploadResults(entries) {
  if (!entries.length) return;
  const key = (g) => `${g.date}|${g.set}|${g.side}`;
  const keys = new Set(entries.map(key));
  for (let attempt = 1; ; attempt++) {
    const { sha, json } = await getJsonFile(RESULTS);
    const doc = json ? await decryptJson(json, PW) : { v: 1, games: [] };
    doc.games = [...doc.games.filter((g) => !keys.has(key(g))), ...entries];
    const content = Buffer.from(JSON.stringify(await encryptJson(doc, PW), null, 1) + '\n').toString('base64');
    const res = await gh(RESULTS, {
      method: 'PUT',
      body: JSON.stringify({ message: `기록: 봇 투표 결과 ${entries[0].date} (${entries.length}판)`, content, sha, branch: BRANCH }),
    });
    if (res.ok) return;
    // 그 사이에 파일이 바뀌었으면 다시 받아서 시도
    if ((res.status === 409 || res.status === 422) && attempt < 4) continue;
    throw new Error(`GitHub ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
}
