# 릴스 자막에 쓴 한글 서체

| 서체 | 눈누 | 제작사와 이용 조건 |
|---|---|---|
| 야르체 Bold · Regular | [눈누 2007](https://noonnu.cc/font_page/2007) | [디셋](https://bydisset.com/fonts/yareu)의 세로로 긴 명조체. [SIL OFL 1.1 라이선스와 저작권 고지](https://bydisset.com/licenses/yareu.txt)를 확인했다. |
| 조선굴림체 | [눈누 415](https://noonnu.cc/font_page/415) | [조선일보사](https://event.chosun.com/100/100font.html)의 [공식 배포본](https://fontdown.chosun.com/100/ChosunGu.zip)에서 원본 TTF를 꺼내 그대로 사용한다. 개인과 기업 모두 영상 자막에 무료로 사용할 수 있다. 유상 배포와 수정 판매가 금지된다. |
| Pretendard | [눈누 694](https://noonnu.cc/font_page/694) | [길형진](https://github.com/orioncactus/pretendard)의 [SIL OFL 1.1 고지](https://github.com/orioncactus/pretendard/blob/main/LICENSE)는 설치된 패키지의 `dist/LICENSE.txt`에도 있다. |

## 다시 준비하기

`curl`과 `python -m pip install fonttools brotli`로 준비한 환경에서 `python fetch_fonts.py <글꼴저장경로>`를 실행한다. 야르체는 눈누가 배포하는 WOFF2 두 굵기를 확인하고 렌더러용 TTF로 압축을 푼다. 파일 검증에 실패하면 원문과 라이선스를 먼저 비교한다. 조선굴림체는 배포한 TTF를 수정하지 않는다.

Pretendard 1.3.9는 저장소 루트에서 `npm ci`를 실행하면 `node_modules/pretendard/dist/public/static/alternative/`에 굵기별 TTF가 설치된다. 외부 서체 파일을 Git 저장소에 추가하지 않아도 같은 자막을 렌더링할 수 있다.
