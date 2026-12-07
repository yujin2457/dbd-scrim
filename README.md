# dbd-scrim

데바데(Dead by Daylight) 내전 결과 기록과 통계 사이트. GitHub Pages로 배포한다.
주소: https://yujin2457.github.io/dbd-scrim/

비공식 팬 사이트이며, 게임 이미지의 권리는 Behaviour Interactive에 있다.

## 구성

| 경로 | 내용 |
| --- | --- |
| `index.html`, `assets/` | 사이트 화면. 빌드 없이 그대로 배포한다 |
| `assets/stats.js` | 통계 계산 (승률, 킬률, 탈출률, 퍽 채용률 등) |
| `assets/validate.js` | 기록 전 검사 규칙 |
| `assets/crypto.js` | 비밀번호 암호화 (PBKDF2-SHA256 + AES-GCM) |
| `data/site-data.enc.json` | 기록 데이터 원본. 명단 포함, 비밀번호로 암호화됨 |
| `data/catalog.json` | 게임 요소 사전 (한글 공식 명칭과 아이콘 경로). 공개 |
| `icons/` | 퍽·애드온·아이템·오퍼링·킬러 아이콘 |
| `data/sample/` | 화면 확인용 가짜 데이터 |

## 기록 고치기

암호화된 파일이 원본이다. 풀어서 고치고, 검사한 뒤 다시 암호화한다.

```sh
export DBD_SCRIM_PASSWORD=...           # 사이트 비밀번호
node tools/data.mjs decrypt             # → data/raw/site-data.json (저장소에 안 올라감)
# data/raw/site-data.json 편집
node tools/data.mjs encrypt             # 검사 후 → data/site-data.enc.json
```

`main`에 올라가면 GitHub Actions가 자동으로 배포한다.

## 데이터 형식

```json
{
  "players": [{ "id": "p01", "name": "실명", "steamIds": ["스팀 아이디"] }],
  "matches": [{ "id": "2026-12-04-1", "date": "2026-12-04", "teams": { "A": ["p01", "..."], "B": ["..."] }, "memo": "" }],
  "games": [{
    "match": "2026-12-04-1", "set": 1, "killerTeam": "A", "map": "맵 이름",
    "killer": { "player": "p01", "character": "킬러", "perks": ["..."], "addons": ["..."], "offering": "..." },
    "survivors": [{ "player": "p05", "item": "...", "addons": ["..."], "perks": ["..."], "offering": "...", "result": "escaped" }]
  }]
}
```

`result`는 `escaped`(탈출), `sacrificed`(희생), `killed`(처형) 중 하나.
생존자에 선택 칸 `score`(결과창 블러드포인트)와 `votes`(생존자끼리 추천 투표로 받은 표 수, 본인 제외 1인 1표, 4명 합 4)를 적을 수 있다. `cats`(생존자 본인 결과창의 카테고리 블러드포인트 `{objective: 목표, altruism: 이타심, boldness: 대담함}`, 각각 0~10000, 생존은 탈출과 겹쳐서 제외)도 적을 수 있다. 레이팅(임시) 탭의 기여도 계산에 쓴다(목표 20 : 이타심 20 : 대담함 30 : 탈출 20 : 투표 10. 목표·이타심·대담함 70은 `cats`가 있으면 그것(일부만 있으면 없는 사람은 그 판에서 생존자 점수 제외), 없으면 `score`. 없는 항목은 빼고 재분배).
게임에 선택 칸 `gensLeft`(게임이 끝났을 때 남은 발전기 0~5, 0 = 다 돌아감)를 적을 수 있다. 남은 발전기는 올킬일 때만 추가 점수: 킬러 몫 = (킬 + 올킬이면 남은 발전기/5) / 5. 킬 수, 점수, 승패는 저장하지 않고 계산한다.
**간단 기록**: 외부 점수판처럼 킬 수만 남은 게임은 `survivors`를 빈 배열로 두고 `"kills": 0~4`를 넣는다. `map`, 퍽, 애드온, 오퍼링은 비워도 된다. 승패·킬률에는 들어가고, 탈출률·퍽 통계에서는 빠진다.

접속 끊김이나 중도 포기가 나온 게임은 재경기하고 마지막 판만 기록한다.
