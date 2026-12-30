import React, { memo, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { ArrowLeft, ArrowUpRight, Captions, Clock3, GripVertical, Heart, Minus, Pause, Play,
  Search, Shuffle, Sparkle, Volume2, X } from 'lucide-react'
import { Button, Card, CardContent, InputGroup, InputGroupAddon, InputGroupInput,
  ScrollArea, Slider } from './21st/shadcn.jsx'
import { Tabs, TabsList, TabsTrigger, TabsContent } from './21st/tabs.jsx'
import { FloatingPanelRoot, FloatingPanelTrigger, FloatingPanelContent } from './21st/floating-panel.jsx'
import { Artwork, EqualizerBars } from './21st/music-player-card-stack.jsx'
import { captionAt } from './lyrics.js'

const stamp = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2,'0')
const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const likesKey = 'countdown.playlist.likes.v1'
import { moods } from './moods.js'
function readLikes() {
  try { return new Set(JSON.parse(localStorage.getItem(likesKey))) }
  catch { return new Set() }
}

const Covers = memo(function Covers({items, choose}) {
  return <ScrollArea viewportProps={{id:'playlist-list','aria-label':'곡 선택'}}>
    <div className="ny-covers">
      {items.map(item => <Button key={item.id} data-track={item.id} onClick={() => choose(item)}
        title={item.title + ' · ' + item.artist}>
        <Artwork track={item} lazy />
        <strong>{item.title}</strong><small>{item.artist}</small>
      </Button>)}
    </div>
    {!items.length && <p className="pl-empty">표시할 곡이 없어요.</p>}
  </ScrollArea>
})

function Discover({tracks, liked, choose, query, setQuery, mood, setMood}) {
  const term = normalize(query)
  const items = useMemo(() => {
    if (term) return tracks.filter(t => /^\d+$/.test(term) ? t.id === Number(term)
      : normalize([t.title,t.artist,t.album,...t.aliases].join(' ')).includes(term))
    if (mood === 'liked') return tracks.filter(t => liked.has(t.id))
    if (tracks.length < 5) return tracks
    const ids = moods.find(([name]) => name === mood)?.[1] || []
    return ids.map(id => tracks.find(t=>t.id===id)).filter(Boolean)
  }, [term, mood, tracks, liked])
  const [pick] = useState(() => Math.floor(Math.random()*tracks.length))
  const featured = tracks.length === 71 ? [tracks[64], tracks[63], tracks[36]] : tracks.slice(0,3)
  const selected = mood === 'liked' ? 'liked' : mood
  return <div id="playlist-content" className="ny-discover">
    {!term && <div className="ny-picks">
      <div className="ny-fan">
        {featured.map(t=><Button key={t.id} onClick={()=>choose(t)} title={t.title} aria-label={t.title + ' 듣기'}><Artwork track={t}/></Button>)}
      </div>
      <div><h2>새해 첫 곡은<br/>뭘로 할까요?</h2>
        <Button id="ny-random" onClick={()=>choose(tracks[pick])}><Shuffle/>한 곡 추천받기</Button>
      </div>
    </div>}
    <div className="pl-filters">
      <InputGroup className="pl-search">
        <InputGroupAddon><Search /></InputGroupAddon>
        <InputGroupInput id="playlist-query" type="search" value={query} placeholder="곡명이나 가수 검색"
          aria-label="곡 검색" autoComplete="off" onChange={e=>setQuery(e.target.value)} />
        {!!query && <Button aria-label="검색 지우기" onClick={()=>setQuery('')}><X/></Button>}
      </InputGroup>
      <Button id="playlist-favorites" aria-pressed={selected === 'liked'} title="좋아하는 곡"
        aria-label="좋아하는 곡" onClick={()=>{setQuery('');setMood(selected === 'liked'?'새 출발':'liked')}}><Heart/></Button>
    </div>
    <Tabs value={selected} onValueChange={value=>{setMood(value);setQuery('')}}>
      {!term && <TabsList aria-label="새해 첫 곡 주제">
        {moods.map(([name])=><TabsTrigger value={name} key={name}>{name}</TabsTrigger>)}
      </TabsList>}
      <TabsContent value={selected} key={selected}>
        {(term || selected === 'liked') && <b className="ny-found">{term ? '검색 결과' : '좋아하는 곡'} · {items.length}곡</b>}
        <Covers items={items} choose={choose}/>
      </TabsContent>
    </Tabs>
  </div>
}

function Playhead({track, cue, actions, time, lines, playing}) {
  const current = useSyncExternalStore(time.subscribe, time.read)
  const active = captionAt(lines, current, time.rate(), matchMedia('(prefers-reduced-motion:reduce)').matches)
  return <>
    <div className="ny-singing" aria-live="off">
      {active && <span style={playing ? {opacity:active.alpha,transform:'translateY('+active.y+'em)'} : {}}>{active.text}</span>}
    </div>
    <div className="ny-progress" style={{'--pl-cue':cue / track.duration * 100 + '%'}}>
      <Slider id="playlist-seek" aria-label="재생 위치" aria-valuetext={stamp(current)} max={track.duration}
        step={.01} value={[current]} onValueChange={([pos])=>actions.seek(pos)}/>
      <span className="pl-marker" aria-hidden="true"><Sparkle className="pl-star"/></span>
    </div>
    <div className="pl-times"><span id="playlist-elapsed">{stamp(current)}</span>
      <Button id="playlist-cue" title="하이라이트로 이동" onClick={actions.jump}>
        <Sparkle className="pl-star"/> {cue===track.cue?'하이라이트':'선택한 구절'} {stamp(cue)+cue.toFixed(2).slice(-3)}
      </Button>
      <span id="playlist-duration">{stamp(track.duration)}</span>
    </div>
  </>
}

const Verses = memo(function Verses({lines,track,actions,cue,failed}) {
  const selected = lines.reduce((best,[at,line],i)=>line && at >= 10 && at < track.duration-5 &&
    Math.abs(at-cue)<Math.abs((lines[best]?.[0]??Infinity)-cue) ? i : best,-1)
  useLayoutEffect(()=>{
    const list=document.querySelector('#ny-verses'),row=list?.querySelector('[aria-current="true"]')
    if (row) list.scrollTop = row.offsetTop - (list.clientHeight - row.clientHeight)/2
  },[lines,selected])
  return <div className="ny-verse-picker">
    <div className="ny-verse-title"><b>자정에 듣고 싶은 한 줄</b>
      <Button onClick={()=>actions.pickCue(undefined)} disabled={cue===track.cue}>추천 구간으로</Button>
    </div>
    {failed ? <Button onClick={actions.retryText}>가사 다시 불러오기</Button> :
      <ScrollArea viewportProps={{id:'ny-verses','aria-label':'가사로 자정 구간 선택'}}>
        {!lines.length && <p className="pl-empty">가사 불러오는 중…</p>}
        {lines.map(([at,line],i)=>line && at >= 10 && at < track.duration-5 &&
          <Button key={at} data-cue={at} aria-current={selected===i} onClick={()=>actions.pickCue(at)}>
            <small>{stamp(at)}</small><span>{line}</span>
          </Button>)}
      </ScrollArea>}
  </div>
})

function Single({track,playing,armed,likes,toggleLike,actions,cue,time,lines=[],status,captionsOff,captionsFailed,auto}) {
  return <div id="playlist-content" className="ny-song">
    <Card id="playlist-stack">
      <CardContent>
        <Artwork key={track.id} track={track}/>
        <div className="ny-info">
          <strong id="playlist-title" title={track.title}>{track.title}</strong>
          <span id="playlist-artist">{track.artist}</span>
          <small title={track.album}>{track.album}</small>
        </div>
        <Button id="playlist-like" aria-pressed={likes.has(track.id)} aria-label="현재 곡 좋아요" onClick={toggleLike}><Heart/></Button>
      </CardContent>
    </Card>
    <Playhead {...{track,cue,actions,time,lines,playing}}/>
    <div className="pl-controls">
      <Button id="playlist-play" aria-label={armed?'예약 해제':playing?'일시 정지':'재생'} onClick={actions.toggle}>
        {armed || playing ? <Pause className="pl-pause"/> : <Play className="pl-play"/>}
      </Button>
      <div className="pl-volume"><Volume2/>
        <Slider id="playlist-volume" aria-label="음량" min={0} max={1} step={.01} defaultValue={[actions.readVolume()]}
          onValueChange={([v])=>actions.volume(v)}/>
      </div>
      <Button id="ny-auto" aria-pressed={auto} onClick={actions.autoplay} title="같은 분위기의 곡 이어 듣기"><Shuffle/>자동 넘김</Button>
      <Button id="ny-subtitles" aria-pressed={!captionsOff} title="시계 화면에 가사 표시" onClick={actions.captions}><Captions/>가사</Button>
    </div>
    <div className="pl-sync">
      <Button id="playlist-arm" aria-pressed={armed} onClick={()=>actions.schedule('midnight')}>
        <Clock3/><span>{armed?'예약 해제':'자정에 맞추기'}</span>
      </Button>
      <Button id="playlist-rehearse" disabled={armed} onClick={()=>actions.schedule('preview')}>
        <Sparkle className="pl-star"/>10초 미리듣기
      </Button>
    </div>
    <div id="playlist-status" role="status">{status}</div>
    <Verses {...{track,actions,lines,cue,failed:captionsFailed}}/>
  </div>
}

function Player(props) {
  const { open, actions, tracks, track, mini, playing, failed, hasAudio } = props
  const [query,setQuery] = useState('')
  const [mood,setMood] = useState('새 출발')
  const [likes,setLikes] = useState(readLikes)
  const [detail,setDetail] = useState(false)
  function toggleLike() {
    const next = new Set(likes)
    if (next.has(track.id)) next.delete(track.id)
    else next.add(track.id)
    setLikes(next)
    try { localStorage.setItem(likesKey,JSON.stringify([...next])) } catch {}
  }
  const choose = item => { actions.listen(item,0); setDetail(true) }
  return <FloatingPanelRoot isOpen={open} onOpenChange={actions.show}>
    <FloatingPanelTrigger>
      {hasAudio ? <Artwork key={track.id} track={track}/> : <span className="pl-disc" aria-hidden="true"/>}
      <span className="pl-caption"><strong>새해 첫 곡</strong><span id="playlist-mini">{mini || '2027 Playlist'}</span></span>
      {playing ? <EqualizerBars active={open===false && !matchMedia('(prefers-reduced-motion:reduce)').matches}/> : <ArrowUpRight className="pl-open"/>}
    </FloatingPanelTrigger>
    <FloatingPanelContent title="새해 첫 곡">
      <div id="playlist-drag" tabIndex={0} title="끌거나 방향키로 이동 · 두 번 눌러 위치 초기화">
        {detail ? <Button id="ny-back" aria-label="다른 곡 찾기" onClick={()=>setDetail(false)}><ArrowLeft/></Button> : <GripVertical className="pl-drag"/>}
        <strong>{detail?'내 첫 곡':'2027 Playlist'}</strong>
        {!detail && hasAudio && <Button id="ny-return" onClick={()=>setDetail(true)}>{track.title}</Button>}
        <Button id="playlist-close" aria-label="플레이어 접기" onClick={()=>actions.show(false)}><Minus/></Button>
      </div>
      {!track && <div id="playlist-loading" role="status">{failed ? '곡을 가져오지 못했어요.' : '노래를 불러오는 중…'}</div>}
      {failed && <Button id="playlist-retry" onClick={actions.load}>다시 불러오기</Button>}
      {track && (detail ? <Single {...props} likes={likes} toggleLike={toggleLike}/> :
        <Discover tracks={tracks} liked={likes} {...{choose,query,setQuery,mood,setMood}}/>)}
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
    rate: actions.rate,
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
