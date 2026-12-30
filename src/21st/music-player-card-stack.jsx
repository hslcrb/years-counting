// 21st.dev · ShadcnSpace Music Player Card Stack. See LICENSE.shadcnspace.
import React, { useState } from 'react'
import { motion } from 'motion/react'
import { Music2 } from 'lucide-react'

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
