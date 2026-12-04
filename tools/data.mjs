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

const ENC = new URL('../data/site-data.enc.json', import.meta.url);
const RAW = new URL('../data/raw/site-data.json', import.meta.url);

const [cmd, file] = process.argv.slice(2);
const password = () => {
  const pw = process.env.DBD_SCRIM_PASSWORD;
  if (!pw) throw new Error('DBD_SCRIM_PASSWORD 환경 변수가 없습니다.');
  return pw;
};
const readJson = async (p) => JSON.parse(await readFile(p, 'utf8'));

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
  await writeFile(ENC, JSON.stringify(await encryptJson(data, password())) + '\n');
  console.log('암호화함 → data/site-data.enc.json');
} else if (cmd === 'check') {
  check(await readJson(file ?? RAW));
} else {
  console.log('사용법: node tools/data.mjs decrypt | encrypt [파일] | check [파일]');
  process.exit(1);
}
