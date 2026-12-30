# 2027 Playlist 기본 컴포넌트 개발기

## 카탈로그에서 구현까지

재생 목록에서는 검색창 안의 아이콘을 누르면 검색을 시작할 수 있어야 하고, 음량이나 재생 위치는 키보드로도 바뀌어야 한다. 화면 한쪽에 떠 있는 패널에서 곡 목록만 스크롤할 수도 있어야 한다. 이 동작들을 [21st.dev의 shadcn/ui 라이브러리](https://21st.dev/@shadcn/library/shadcn-ui)에서 찾아 아래 여덟 컴포넌트를 골랐다.

21st.dev 플러그인의 검색 도구가 연결되지 않아 공개 카탈로그에서 항목을 확인했다. 구현은 같은 제작자의 공식 `new-york-v4` 레지스트리에서 받았다. 표에서 각 원본의 `files[0].content`가 비교할 TSX 소스다. [프로젝트의 JSX 모듈](../src/21st/shadcn.jsx)에 사용한 부분을 모았고 [원본 MIT 고지](../src/21st/LICENSE.shadcn)를 함께 보관했다.

| 21st.dev 항목 | 공식 소스 | 이 모듈에서 내보내는 이름 |
| --- | --- | --- |
| [Button](https://21st.dev/@shadcn/components/button) | [button.json](https://ui.shadcn.com/r/styles/new-york-v4/button.json) | `Button` |
| [Badge](https://21st.dev/@shadcn/components/badge) | [badge.json](https://ui.shadcn.com/r/styles/new-york-v4/badge.json) | `Badge` |
| [Card](https://21st.dev/@shadcn/components/card) | [card.json](https://ui.shadcn.com/r/styles/new-york-v4/card.json) | `Card`, `CardContent` |
| [Item](https://21st.dev/@shadcn/components/item) | [item.json](https://ui.shadcn.com/r/styles/new-york-v4/item.json) | `ItemGroup`, `Item`, `ItemMedia`, `ItemContent`, `ItemTitle`, `ItemDescription` |
| [Input](https://21st.dev/@shadcn/components/input) | [input.json](https://ui.shadcn.com/r/styles/new-york-v4/input.json) | `Input` |
| [Input Group](https://21st.dev/@shadcn/components/input-group) | [input-group.json](https://ui.shadcn.com/r/styles/new-york-v4/input-group.json) | `InputGroup`, `InputGroupInput`, `InputGroupAddon` |
| [Slider](https://21st.dev/@shadcn/components/slider) | [slider.json](https://ui.shadcn.com/r/styles/new-york-v4/slider.json) | `Slider` |
| [Scroll Area](https://21st.dev/@shadcn/components/scroll-area) | [scroll-area.json](https://ui.shadcn.com/r/styles/new-york-v4/scroll-area.json) | `ScrollArea` |

작업 당시 Badge는 라이브러리 목록에 있었고 개별 페이지에서 HTTP 404가 반환됐다. 이 항목을 다시 확인할 때는 위 라이브러리 목록과 공식 소스를 함께 보면 된다.

## 이식하며 유지한 동작

- 버튼, 배지, 목록 항목에서 `asChild`를 지정하면 Radix의 `Slot`이 자식 요소에 속성과 이벤트를 전달한다. 예를 들어 링크 위에 버튼을 한 겹 더 만들지 않고 링크 자체에 버튼의 표시 방식을 적용할 수 있다.
- 검색 아이콘 영역을 클릭하면 같은 입력 그룹의 `input`에 초점이 간다. 아이콘 영역 안에 있는 버튼을 클릭한 경우에는 버튼이 초점을 유지한다. 이때 `event.target.closest('button')` 검사를 유지해야 버튼 안쪽의 SVG를 눌러도 같은 결과가 나온다.
- 슬라이더는 `value`가 있으면 해당 배열을, 없으면 `defaultValue`를 읽어 손잡이 개수를 정한다. 음량처럼 손잡이 하나를 쓰는 입력에는 `value={[0.8]}`처럼 원소 하나가 든 배열을 전달한다.
- 스크롤 영역은 바깥 틀, 안쪽 뷰포트, 세로 스크롤 막대, 막대 손잡이, 모서리로 구성된다. 곡을 바꿀 때 목록 안에서만 이동하려면 안쪽 뷰포트의 `scrollTop`을 바꿔야 한다.

## 프로젝트에 맞춰 바꾼 부분

TSX를 JSX로 옮기며 Radix의 개별 패키지를 사용했다. 원본의 Tailwind 클래스와 클래스 조합 함수는 제거했다. 원래의 `data-slot`, `data-variant`, `data-size`, `data-align`을 CSS 선택자로 사용할 수 있고 호출자가 지정한 `className`과 `ref`도 그대로 전달된다. 예를 들어 검색용 `InputGroupInput`의 최종 요소는 `input[data-slot="input-group-control"]`이다.

슬라이더는 Radix가 `role="slider"`를 손잡이에 지정한다. 손잡이가 하나일 때는 `aria-label`, `aria-labelledby`, `aria-valuetext`도 그 요소에 전달하도록 보완했다. 두 손잡이가 있는 범위 선택기는 Radix의 개별 레이블을 유지한다. `ScrollArea`에는 `viewportProps`를 추가했다. 바깥 틀의 속성과 별개로 실제 스크롤 요소에 ID, 참조, 접근성 이름, 스크롤 이벤트를 지정할 수 있다.

## 동작 확인 기록

16개 내보내기 항목을 모두 사용하는 작은 React 화면을 Vite로 메모리에서 빌드했다. Chromium에서 Playwright로 다음 동작을 확인했다. 이 검증은 기본 컴포넌트만 대상으로 했고 음원 요청은 발생하지 않았다.

| 조작 | 확인 결과 |
| --- | --- |
| 링크에 `Button asChild`, 강조 텍스트에 `Badge asChild` 적용 | 링크와 강조 요소에 각 슬롯이 직접 붙었다. |
| 검색 영역의 아이콘 자리와 내부 버튼을 차례로 클릭 | 입력창에 초점이 갔다가 버튼으로 이동했다. |
| 음량을 0.8, 간격을 0.01로 지정하고 오른쪽 방향키 입력 | 접근성 이름으로 찾은 슬라이더의 값 설명이 80%에서 81%로 바뀌었다. |
| 범위 선택기를 추가 | 단일 슬라이더와 합쳐 손잡이 세 개가 확인됐다. |
| 항목 20개를 100px 높이의 뷰포트에 넣고 `scrollTop` 변경 | 뷰포트에 지정한 ID와 클래스가 유지됐고, 안쪽 목록이 100px 이동했다. |

레지스트리는 갱신될 수 있다. 다시 이식할 때는 위 표의 원본에서 슬롯 이름과 컴포넌트 구조를 비교하고 입력 초점, 키보드 조절, 목록 스크롤을 다시 확인한다.
