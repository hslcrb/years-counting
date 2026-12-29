# 새해 카운트다운

[**newyear.rhee.life**](https://newyear.rhee.life/) · [카운트다운 개발기](docs/DEVELOPMENT.md) · [채팅과 함께 보기 개발기](docs/LIVE.md) · [모바일 화면](docs/screens/live-mobile.png)

서울의 다음 1월 1일 0시까지 남은 시간을 일·시간·분·초·밀리초로 셉니다. **마지막 10초 미리보기**를 누르면 구호와 불꽃놀이를 볼 수 있습니다. 종료 버튼이나 Esc로 돌아옵니다.

[![하늘을 배경으로 은색 2027과 다섯 장의 숫자 카드가 보이는 카운트다운](docs/screens/live-home.png)](https://newyear.rhee.life/)

- 화면을 누르면 그 자리에 불꽃이 터집니다. 동작 줄이기 설정을 켜면 숫자는 그대로 갱신되고 애니메이션은 멈춥니다.
- 소리는 처음에 꺼져 있습니다. 오른쪽 위에서 효과음, 공유, 지원 기기의 전체 화면을 제어합니다.
- 실제 자정이 시연보다 우선합니다. 30초간 새해를 축하한 후 다음 해로 넘어갑니다.
- 기기 시계를 기준으로 계산합니다. 밀리초 단위의 값을 화면 주사율에 맞춰 표시합니다.

## 내 화면 꾸미기

**꾸미기**를 누르면 자신의 브라우저에서만 화면이 바뀝니다. 딸기 공주, 늪지의 왕자 등 여섯 테마에서 시작해 색과 효과를 조절하세요. 글자·로고 탭에서는 연도 대신 쓸 문구, 글꼴, 이미지 로고와 자정 인사를 정합니다. 스티커 탭에서 사진이나 움직이는 GIF를 붙이고 화면 위에서 옮기고 돌릴 수 있습니다.

**꾸미기 → 파일 → 파일로 저장**을 누르면 폰트와 직접 넣은 이미지까지 `.nylook.json` 한 파일에 담깁니다. 다른 브라우저나 초기화한 기기에서 **파일 불러오기**를 선택해 복원하세요. 자동 저장 위치는 현재 사이트의 IndexedDB입니다. 사이트 데이터를 삭제하기 전에 파일을 따로 보관하세요. 일반 공유 링크에는 꾸미기 정보가 들어가지 않습니다.

[편집기 화면](docs/screens/studio.png) · [휴대폰 생일 예제](docs/screens/birthday.png) · [꾸미기 개발기](docs/STUDIO.md) · [파일 형식 가이드](https://newyear.rhee.life/looks/) · [CC0 JSON Schema](public/looks/v1.schema.json) · [생일 설정 파일](public/looks/birthday.nylook.json)

## 함께 새해를 맞는 방법

- **실시간 채팅**에서 익명으로 대화하세요. 사진을 붙여넣거나 파일로 선택하고, 움직이는 GIF는 1MiB 이하로 보내세요. 내 메시지를 삭제하거나 상대방의 글을 내 화면에서 숨길 수 있습니다.
- **함께 보기**에서 석촌호수·잠실대교 카메라를 선택하거나 유튜브 영상 주소를 붙여넣으세요. **초대 링크**를 친구와 공유하고 모니터에서도 열면 같은 영상을 보며 대화할 수 있습니다.
- 방장이 재생·일시정지·영상 변경을 제어합니다. 방을 만든 탭을 열어 두세요. 참여자는 처음에 음소거로 접속합니다. 차이가 느껴지면 **다시 맞추기**를 누르세요. 채팅을 접으면 모니터가 커집니다.
- 석촌호수 카메라는 상시 전망 영상입니다. [공식 불꽃쇼 안내](https://www.lwt.co.kr/ko/thecountdown.do)에서 행사 전용 유튜브 라이브 주소가 확인되면 **영상 변경**에 붙여넣으세요. 외부 재생을 허용한 영상만 시청할 수 있습니다.
- 공개 채팅은 누구나 읽을 수 있습니다. 초대방도 링크를 아는 사람은 들어올 수 있습니다. 대화는 최대 1시간 동안 최근 80건, 첨부 12건까지 남습니다. 개인정보가 담긴 파일은 올리지 마세요.

[영상 선택 화면](docs/screens/cameras.png) · [함께 보는 모니터](docs/screens/monitor.png) · [모바일 시청방](docs/screens/monitor-mobile.png)

## 로컬 실행

[Node 버전](.node-version)을 사용합니다.

```sh
npm ci
npm run dev
```

## 검사와 배포

```sh
npm test
npx playwright install chromium
npm run test:e2e
npm run build
npm run deploy -- --dry-run
```

Cloudflare Workers Builds가 main 푸시를 감지하면 단위 테스트와 빌드를 실행하고 정적 파일과 채팅 서버를 years-counting Worker에 함께 배포합니다. 방별 저장소는 SQLite 기반 Durable Objects입니다. 커스텀 도메인은 Worker에 연결돼 있습니다. [변경 내역과 검증 방법](docs/DEVELOPMENT.md)을 참고하세요.

[글꼴 라이선스](public/font-licenses.txt) · [연도 숫자 생성 코드](scripts/render_year.py)
