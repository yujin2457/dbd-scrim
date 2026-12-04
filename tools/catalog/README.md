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

## 킬러 썸네일 (게임 킬러 선택 화면 그림)

`icons/killers/`는 킬러 선택 화면의 상반신 그림(위키 `Kxx_charPreview_portrait.png`)을 256px로 줄인 것이다.
위키에 이 그림이 없는 최근 킬러(K36 리치 이후)는 배경 없는 `Kxx_TheName_Portrait.png`를 비슷한 배경에 얹어 만든다.

1. 위키 `list=allimages&aiprefix=K`에서 이름에 `_Portrait`가 든 파일의 URL을 `portraits.json`({파일명: URL})으로 저장
2. `killer_names.json`에 `data/catalog.json`의 킬러 영문명 목록 저장
3. `python3 fetch_portraits.py`
