# 새해 카운트다운

[**newyear.rhee.life**](https://newyear.rhee.life/) · [개발기](docs/DEVELOPMENT.md) · [모바일 화면](docs/screens/mobile.png)

서울의 다음 1월 1일 0시까지 남은 시간을 일·시간·분·초·밀리초로 셉니다. **마지막 10초 미리보기**를 누르면 구호와 불꽃놀이를 볼 수 있습니다. 종료 버튼이나 Esc로 돌아옵니다.

[![하늘을 배경으로 은색 2027과 다섯 장의 숫자 카드가 보이는 카운트다운](docs/screens/desktop.png)](https://newyear.rhee.life/)

- 화면을 누르면 그 자리에 불꽃이 터집니다. 동작 줄이기 설정을 켜면 숫자는 그대로 갱신되고 애니메이션은 멈춥니다.
- 소리는 처음에 꺼져 있습니다. 오른쪽 위에서 효과음, 공유, 지원 기기의 전체 화면을 제어합니다.
- 실제 자정이 시연보다 우선합니다. 30초간 새해를 축하한 후 다음 해로 넘어갑니다.
- 기기 시계를 기준으로 계산합니다. 밀리초 단위의 값을 화면 주사율에 맞춰 표시합니다.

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

Cloudflare Workers Builds가 main 푸시를 감지하면 단위 테스트와 빌드를 실행하고 dist를 years-counting Worker에 배포합니다. 커스텀 도메인은 Worker에 연결돼 있습니다. [변경 내역과 검증 방법](docs/DEVELOPMENT.md)을 참고하세요.

[글꼴 라이선스](public/font-licenses.txt) · [연도 숫자 생성 코드](scripts/render_year.py)
