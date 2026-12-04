# 게임 요소 사전 갱신

`data/catalog.json`과 `icons/`를 만드는 스크립트. 새 퍽·킬러가 나오면 다시 돌린다.

1. 데바데 위키(deadbydaylight.wiki.gg)에서 데이터 모듈을 내려받는다:
   `Module:Datatable`, `Module:Datatable/Loadout`, `Module:Datatable/Icons` (`?action=raw`)
   → `Datatable.lua`, `Datatable_Loadout.lua`, `Datatable_Icons.lua`
2. `python3 parse.py` → `catalog_en.json` (영문명, 희귀도, 아이콘 파일명)
3. `python3 fetch.py ../../icons` → 아이콘을 96px webp로 받고 `catalog_en_icons.json` 생성
4. `python3 build_catalog.py catalog_en_icons.json ../../data/catalog.json` → 한글 명칭을 붙인 최종 사전

한글 명칭(`ko_*.json`)은 나무위키 "DEAD BY DAYLIGHT/기술/살인마·생존자", "DEAD BY DAYLIGHT/살인마", "DEAD BY DAYLIGHT/맵" 문서에서 옮겼다.
한글 명칭을 못 찾은 항목은 영문명을 그대로 키로 쓴다. 애드온·아이템·오퍼링은 아직 영문명이다.
아이콘 권리는 Behaviour Interactive에 있다.

## 킬러 썸네일

`icons/killers/`는 나무위키 킬러 문서 오른쪽 그림처럼, 위키의 배경 없는 킬러 그림(`Kxx_TheName_Portrait.png`)을
검붉은 액자 배경(`killer_bg.png`, 나무위키 문서에서 쓰는 배경)에 얹어 240×293으로 만든 것이다.

1. 위키 `list=allimages&aiprefix=K`에서 이름에 `_Portrait`가 든 파일의 URL을 `portraits.json`({파일명: URL})으로 저장
2. `killer_names.json`에 `data/catalog.json`의 킬러 영문명 목록 저장
3. `python3 fetch_portraits.py`
