#!/usr/bin/env node
// 기록 데이터 도구. 암호화된 data/site-data.enc.json이 원본이고,
// 고칠 때는 풀어서(decrypt) 편집한 뒤 검사하고 다시 암호화(encrypt)한다.
//
//   DBD_SCRIM_PASSWORD=... node tools/data.mjs decrypt            → data/raw/site-data.json
//   DBD_SCRIM_PASSWORD=... node tools/data.mjs encrypt [파일]     → data/site-data.enc.json
//   node tools/data.mjs check [파일]                               → 검사 규칙만 실행
//
// data/raw/는 .gitignore에 있어 저장소에 올라가지 않는다.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { encryptJson, decryptJson } from '../assets/crypto.js';
import { validate } from '../assets/validate.js';
import { normalize } from '../assets/stats.js';

const ENC = new URL('../data/site-data.enc.json', import.meta.url);
const RAW = new URL('../data/raw/site-data.json', import.meta.url);

const [cmd, file] = process.argv.slice(2);
const password = () => {
  const pw = process.env.DBD_SCRIM_PASSWORD;
  if (!pw) throw new Error('DBD_SCRIM_PASSWORD 환경 변수가 없습니다.');
  return pw;
};
const readJson = async (p) => JSON.parse(await readFile(p, 'utf8'));

// 사전에 없는 이름은 오류가 아니라 경고로 알려준다 (오타나 잘못 읽은 아이콘일 수 있음).
async function warnUnknown(data) {
  normalize(data);
  const cat = await readJson(new URL('../data/catalog.json', import.meta.url));
  const has = (kind, n) => !n || n in cat[kind] || Object.values(cat[kind]).some((e) => e.en.toLowerCase() === n.toLowerCase());
  const warn = new Set();
  for (const g of data.games) {
    const k = g.killer, w = `${g.match} ${g.set}세트 ${g.killerTeam}팀`;
    if (g.map && !has('maps', g.map)) warn.add(`${w}: 맵 "${g.map}"`);
    if (!has('killers', k.character)) warn.add(`${w}: 킬러 "${k.character}"`);
    k.perks.forEach((n) => has('killerPerks', n) || warn.add(`${w}: 킬러 퍽 "${n}"`));
    k.addons.forEach((n) => has('killerAddons', n) || warn.add(`${w}: 킬러 애드온 "${n}"`));
    if (k.offering && !has('offerings', k.offering)) warn.add(`${w}: 오퍼링 "${k.offering}"`);
    for (const s of g.survivors) {
      s.perks.forEach((n) => has('survivorPerks', n) || warn.add(`${w}: 생존자 퍽 "${n}"`));
      if (!has('items', s.item)) warn.add(`${w}: 아이템 "${s.item}"`);
      s.addons.forEach((n) => has('itemAddons', n) || warn.add(`${w}: 아이템 애드온 "${n}"`));
      if (!has('offerings', s.offering)) warn.add(`${w}: 오퍼링 "${s.offering}"`);
    }
  }
  if (warn.size) {
    console.warn(`사전에 없는 이름 ${warn.size}건 (아이콘이 글자로 보임):`);
    for (const x of warn) console.warn(' - ' + x);
  }
}

function check(data) {
  const errs = validate(data);
  if (errs.length) {
    console.error(`검사 실패 ${errs.length}건:`);
    for (const e of errs) console.error(' - ' + e);
    process.exit(1);
  }
  console.log(`검사 통과: 플레이어 ${data.players.length}명, 내전 ${data.matches.length}회, 게임 ${data.games.length}판`);
}

if (cmd === 'decrypt') {
  const data = await decryptJson(await readJson(ENC), password());
  await mkdir(new URL('../data/raw/', import.meta.url), { recursive: true });
  await writeFile(RAW, JSON.stringify(data, null, 2) + '\n');
  console.log('풀었음 → data/raw/site-data.json');
} else if (cmd === 'encrypt') {
  const data = await readJson(file ?? RAW);
  check(data);
  await warnUnknown(data);
  await writeFile(ENC, JSON.stringify(await encryptJson(data, password())) + '\n');
  console.log('암호화함 → data/site-data.enc.json');
} else if (cmd === 'check') {
  const d = await readJson(file ?? RAW);
  check(d);
  await warnUnknown(d);
} else {
  console.log('사용법: node tools/data.mjs decrypt | encrypt [파일] | check [파일]');
  process.exit(1);
}
