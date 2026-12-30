const icons = {
  close:'M5 12h14', open:'m9 6 6 6-6 6',
  prev:'M5 5v14M19 5 8 12l11 7Z', next:'M19 5v14M5 5l11 7-11 7Z',
  play:'M6 4v16l14-8Z', pause:'M7 5h3v14H7zM14 5h3v14h-3z',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  clock:'M12 6v6l4 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z',
  star:'M12 2Q13 11 22 12 13 13 12 22 11 13 2 12 11 11 12 2Z',
  volume:'M3 9v6h4l6 5V4L7 9ZM17 9q3 3 0 6m3-9q5 6 0 12',
  drag:'M9 6h.1M15 6h.1M9 12h.1M15 12h.1M9 18h.1M15 18h.1',
}
export const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24" class="pl-${name === 'search' ? 'magnifier' : name}"><path d="${icons[name]}"/></svg>`
const vinyl = '<span class="pl-disc" aria-hidden="true"></span>'

export function mountPlaylist() {
  document.querySelector('#stage').insertAdjacentHTML('beforeend', `
    <div id="playlist">
      <button id="playlist-open" aria-expanded="false" aria-controls="playlist-panel" title="클릭해서 열기 · 끌어서 이동">
        ${vinyl}<span class="pl-caption"><strong>2027 Playlist</strong><span id="playlist-mini">새해 첫 곡 고르기</span></span>${icon('open')}
      </button>
      <section id="playlist-panel" aria-label="2027 Playlist" hidden>
        <div id="playlist-drag" tabindex="0" title="끌거나 방향키로 이동 · 두 번 눌러 위치 초기화">
          ${icon('drag')}<strong>2027 Playlist</strong><span id="playlist-count"></span>
          <button id="playlist-close" aria-label="플레이리스트 접기">${icon('close')}</button>
        </div>
        <div id="playlist-loading" role="status">곡 목록을 불러오는 중…</div>
        <button id="playlist-retry" hidden>다시 불러오기</button>
        <div id="playlist-content" hidden>
          <div class="pl-now">${vinyl}<div><strong id="playlist-title"></strong><span id="playlist-artist"></span></div></div>
          <div class="pl-wave">
            <div id="playlist-wave" aria-hidden="true"></div>
            <span class="pl-marker" aria-hidden="true">${icon('star')}</span>
            <input type="range" id="playlist-seek" aria-label="재생 위치" min="0" step="0.01" value="0">
          </div>
          <div class="pl-times"><span id="playlist-elapsed">0:00</span>
            <button id="playlist-cue" title="하이라이트로 이동"></button><span id="playlist-duration"></span>
          </div>
          <div class="pl-controls">
            <button id="playlist-prev" aria-label="이전 곡">${icon('prev')}</button>
            <button id="playlist-play" aria-label="재생">${icon('play')}</button>
            <button id="playlist-next" aria-label="다음 곡">${icon('next')}</button>
            <label>${icon('volume')}<input id="playlist-volume" aria-label="볼륨" type="range" min="0" max="1" step="0.01" value="0.8"></label>
          </div>
          <div class="pl-sync">
            <button id="playlist-arm" aria-pressed="false">${icon('clock')}<span>자정에 맞추기</span></button>
            <button id="playlist-rehearse">${icon('star')}10초 미리듣기</button>
          </div>
          <div id="playlist-status" role="status"></div>
          <label class="pl-search">${icon('search')}<input id="playlist-query" type="search" placeholder="곡명, 가수 또는 번호 검색" aria-label="곡 검색" autocomplete="off"></label>
          <div id="playlist-list" aria-label="곡 목록"></div>
        </div>
        <audio id="playlist-audio" preload="none"></audio>
      </section>
    </div>`)
}
