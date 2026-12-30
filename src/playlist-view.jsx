import React, { memo, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { ChevronRight, Clock3, GripVertical, Heart, Minus, Pause, Play, Search, SkipBack,
  SkipForward, Sparkle, Volume2 } from 'lucide-react'
import { Badge, Button, ItemGroup, Item, ItemContent, ItemTitle, ItemDescription, ItemMedia,
  InputGroup, InputGroupAddon, InputGroupInput, ScrollArea, Slider } from './21st/shadcn.jsx'
import { FloatingPanelRoot, FloatingPanelTrigger, FloatingPanelContent } from './21st/floating-panel.jsx'
import { Artwork, MusicPlayerCardStack } from './21st/music-player-card-stack.jsx'

const stamp = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const likesKey = 'countdown.playlist.likes.v1'

function readLikes() {
  try { return new Set(JSON.parse(localStorage.getItem(likesKey))) }
  catch { return new Set() }
}

const Wave = memo(({ track }) => <div id="playlist-wave" aria-hidden="true">
  {track.wave.map((value, i) => <i key={i} style={{ height: Math.max(4, value) + '%' }} />)}
</div>)

function Playhead({ track, actions, time }) {
  const current = useSyncExternalStore(time.subscribe, time.read)
  return <>
    <div className="pl-wave" style={{ '--pl-progress': Math.min(100, current / track.duration * 100) + '%',
      '--pl-cue': track.cue / track.duration * 100 + '%' }}>
      <Wave track={track} />
      <span className="pl-marker" aria-hidden="true"><Sparkle className="pl-star" /></span>
      <Slider id="playlist-seek" aria-label="재생 위치" aria-valuetext={stamp(current)}
        max={track.duration} step={.01} value={[current]} onValueChange={([pos]) => actions.seek(pos)} />
    </div>
    <div className="pl-times">
      <span id="playlist-elapsed">{stamp(current)}</span>
      <Button id="playlist-cue" variant="ghost" title="하이라이트로 이동"
        onClick={() => actions.listen(track, track.cue)}>
        <Sparkle className="pl-star" /> 하이라이트 {stamp(track.cue) + track.cue.toFixed(2).slice(-3)}
      </Button>
      <span id="playlist-duration">{stamp(track.duration)}</span>
    </div>
  </>
}

const TrackList = memo(({ items, track, actions }) => {
  useLayoutEffect(() => { document.getElementById('playlist-list').scrollTop = 0 }, [items])
  return <ScrollArea viewportProps={{ id: 'playlist-list', 'aria-label': '곡 목록' }}>
    <ItemGroup role="group" aria-label="재생할 곡">
      {items.map(item => <Item key={item.id} asChild>
        <Button variant="ghost" data-track={item.id} aria-current={item === track}
          onClick={() => actions.listen(item, 0)}>
          <span>{String(item.id).padStart(2,'0')}</span>
          <ItemMedia variant="image"><Artwork track={item} lazy /></ItemMedia>
          <ItemContent>
            <ItemTitle>{item.title}</ItemTitle>
            <ItemDescription>{item.artist}</ItemDescription>
          </ItemContent>
          <span>{stamp(item.duration)}</span>
        </Button>
      </Item>)}
    </ItemGroup>
    {!items.length && <p className="pl-empty">표시할 곡이 없어요.</p>}
  </ScrollArea>
})

function Player({ open, actions, time, tracks, track, mini, playing, armed, failed, status }) {
  const [term, setTerm] = useState('')
  const [liked, setLiked] = useState(readLikes)
  const [favorites, setFavorites] = useState(false)
  const toggleLike = () => {
    const next = new Set(liked)
    if (next.has(track.id)) next.delete(track.id)
    else next.add(track.id)
    setLiked(next)
    try { localStorage.setItem(likesKey, JSON.stringify([...next])) } catch { /* session only */ }
  }
  const visible = useMemo(() => tracks.filter(item => {
    if (favorites && !liked.has(item.id)) return false
    if (/^\d+$/.test(term)) return item.id === Number(term)
    return !term || normalize([item.title, item.artist, item.album, ...item.aliases].join(' ')).includes(term)
  }), [tracks, term, favorites, liked])
  return <FloatingPanelRoot isOpen={open} onOpenChange={actions.show}>
    <FloatingPanelTrigger>
      <span className="pl-disc" aria-hidden="true" />
      <span className="pl-caption"><strong>2027 Playlist</strong>
        <span id="playlist-mini">{mini || '새해 첫 곡 고르기'}</span></span>
      <ChevronRight className="pl-open" />
    </FloatingPanelTrigger>
    <FloatingPanelContent title="2027 Playlist">
      <div id="playlist-drag" tabIndex={0} title="끌거나 방향키로 이동 · 두 번 눌러 위치 초기화">
        <GripVertical className="pl-drag" /><strong>2027 Playlist</strong>
        {!!tracks.length && <Badge id="playlist-count">{visible.length}곡</Badge>}
        <Button variant="ghost" id="playlist-close" aria-label="플레이리스트 접기" onClick={() => actions.show(false)}><Minus /></Button>
      </div>
      {!track && <div id="playlist-loading" role="status">
        {failed ? '곡 목록을 가져오지 못했어요.' : '곡 목록을 불러오는 중…'}
      </div>}
      {failed && <Button id="playlist-retry" onClick={actions.load}>다시 불러오기</Button>}
      {track && <div id="playlist-content">
        <MusicPlayerCardStack tracks={tracks} track={track} playing={open && playing}
          liked={liked.has(track.id)} onToggleLike={toggleLike} onStep={actions.step} />
        <Playhead track={track} actions={actions} time={time} />
        <div className="pl-controls">
          <Button variant="ghost" id="playlist-prev" aria-label="이전 곡" onClick={() => actions.step(-1)}><SkipBack className="pl-prev" /></Button>
          <Button id="playlist-play" aria-label={armed ? '예약 해제' : playing ? '일시 정지' : '재생'} onClick={actions.toggle}>
            {armed || playing ? <Pause className="pl-pause" /> : <Play className="pl-play" />}
          </Button>
          <Button variant="ghost" id="playlist-next" aria-label="다음 곡" onClick={() => actions.step(1)}><SkipForward className="pl-next" /></Button>
          <div className="pl-volume"><Volume2 />
            <Slider id="playlist-volume" aria-label="음량" min={0} max={1} step={.01} defaultValue={[.8]}
              onValueChange={([value]) => actions.volume(value)} />
          </div>
        </div>
        <div className="pl-sync">
          <Button id="playlist-arm" aria-pressed={armed} onClick={() => actions.schedule('midnight')}>
            <Clock3 /><span>{armed ? '예약 해제' : '자정에 맞추기'}</span>
          </Button>
          <Button id="playlist-rehearse" disabled={armed} onClick={() => actions.schedule('preview')}>
            <Sparkle className="pl-star" />10초 미리듣기
          </Button>
        </div>
        <div id="playlist-status" role="status">{status}</div>
        <div className="pl-filters">
          <InputGroup className="pl-search">
            <InputGroupAddon><Search /></InputGroupAddon>
            <InputGroupInput id="playlist-query" type="search" autoComplete="off" aria-label="곡 검색"
              placeholder="곡명, 가수 또는 번호 검색" onChange={e => setTerm(normalize(e.target.value))} />
          </InputGroup>
          <Button id="playlist-favorites" aria-pressed={favorites} title="좋아하는 곡만 보기"
            aria-label="좋아하는 곡만 보기" onClick={() => setFavorites(!favorites)}><Heart /></Button>
        </div>
        <TrackList items={visible} track={track} actions={actions} />
      </div>}
    </FloatingPanelContent>
  </FloatingPanelRoot>
}

export function mountPlaylist(actions) {
  const layer = document.createElement('div')
  layer.id = 'playlist'
  document.querySelector('#stage').append(layer)
  const root = createRoot(layer)
  // Only the playhead subscribes to the media clock. Never reconcile the queue on a tick.
  let current = 0, changed
  const time = {
    read: () => current,
    subscribe: fn => { changed = fn; return () => { changed = null } },
  }
  let state = { tracks: [], open: false }
  function update(patch) {
    if (Object.entries(patch).every(([name, value]) => state[name] === value)) return
    state = { ...state, ...patch }
    root.render(<Player {...state} actions={actions} time={time} />)
  }
  flushSync(() => update({ playing: false }))
  return {
    update,
    show: open => flushSync(() => update({ open })),
    progress(value) { if (value !== current) { current = value; changed?.() } },
  }
}
