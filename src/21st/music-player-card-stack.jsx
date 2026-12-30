// 21st.dev · ShadcnSpace Music Player Card Stack. See LICENSE.shadcnspace.
import React, { useState } from 'react'
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react'
import { Heart, Music2 } from 'lucide-react'
import { Badge, Button, Card, CardContent } from './shadcn.jsx'

const MotionCard = motion.create(Card)
const wrap = (value, total) => ((value % total) + total) % total

export function Artwork({ track, lazy = false }) {
  const [failed, setFailed] = useState(false)
  return track.art && !failed
    ? <img className="pl-art" data-kind={track.artKind} src={track.art} draggable={false}
        loading={lazy ? 'lazy' : 'eager'} alt="" decoding="async" onError={() => setFailed(true)} />
    : <span className="pl-art"><Music2 /></span>
}

export function EqualizerBars({ active }) {
  return <span className="pl-bars" aria-hidden="true">
    {[.47, .64, .53, .72].map((duration, i) => <motion.span key={i}
      animate={active ? { scaleY: [.25, 1, .4, .82, .25] } : { scaleY: .38 }}
      transition={active ? { repeat: Infinity, duration, delay: i * .06 } : { duration: 0 }} />)}
  </span>
}

function StackCard({ track, offset, reduce, playing, onStep }) {
  const present = useIsPresent()
  const front = present && offset === 0
  const turn = (_event, info) => {
    if (Math.abs(info.offset.x) < 15 || Math.abs(info.offset.y) > Math.abs(info.offset.x)) return
    const shift = Math.round(-info.offset.x / 125 - info.velocity.x / 700)
    if (shift) onStep(Math.sign(shift))
  }
  return <MotionCard inert={!front} aria-hidden={!front} className="pl-sleeve"
    style={{ zIndex: 3 - offset }}
    initial={reduce ? false : { scale: .9, y: -16, opacity: 0 }}
    animate={{ scale: 1 - offset * .065, y: -offset * 8, opacity: 1 }}
    exit={reduce ? { opacity: 0 } : { x: -130, rotate: -9, opacity: 0 }}
    transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 340, damping: 32 }}
    drag={front && !reduce ? 'x' : false} dragMomentum={false} dragElastic={.34}
    dragConstraints={{ left: 0, right: 0 }} onPanEnd={front ? turn : undefined}>
    {track.art && <img className="pl-wash" draggable={false} src={track.art} alt="" />}
    <CardContent>
      <div className="pl-lp"><span className="pl-disc" aria-hidden="true" /><Artwork track={track} /></div>
      <div className="pl-info">
        <Badge>{playing && front && <EqualizerBars active={!reduce} />}
          TRACK {String(track.id).padStart(2, '0')}</Badge>
        <strong id={front ? 'playlist-title' : undefined} title={track.title}>{track.title}</strong>
        <span id={front ? 'playlist-artist' : undefined} title={track.album}>{track.artist}</span>
      </div>
    </CardContent>
  </MotionCard>
}

export function MusicPlayerCardStack({ tracks, track, playing, liked, onToggleLike, onStep }) {
  const index = tracks.indexOf(track)
  const reduce = useReducedMotion()
  // Bound the number of mounted cards even for a long queue. Each keeps its ID on wrap.
  const cards = Array.from({ length: Math.min(3, tracks.length) }, (_, offset) => {
    const item = tracks[wrap(index + offset, tracks.length)]
    return <StackCard key={item.id} track={item} offset={offset} playing={playing}
      reduce={reduce} onStep={onStep} />
  })
  return <div id="playlist-stack">
    <AnimatePresence initial={false}>{cards}</AnimatePresence>
    <Button id="playlist-like" variant="ghost" size="icon" aria-label="현재 곡 좋아요"
      aria-pressed={liked} onClick={onToggleLike} title="좋아하는 곡에 추가하거나 빼기"><Heart /></Button>
  </div>
}
