// cult/ui Floating Panel, ported for a draggable, persistent stage. See LICENSE.cult-ui.
import React, { createContext, useContext } from 'react'
import { motion, MotionConfig } from 'motion/react'
import { Button } from './shadcn.jsx'

const FloatingPanelContext = createContext(null)
const transition = { type: 'spring', bounce: .1, duration: .4 }

export function FloatingPanelRoot({ children, isOpen, onOpenChange }) {
  return <FloatingPanelContext.Provider value={{ isOpen, onOpenChange }}>
    <MotionConfig reducedMotion="user" transition={transition}>{children}</MotionConfig>
  </FloatingPanelContext.Provider>
}

export function FloatingPanelTrigger({ children }) {
  const { isOpen, onOpenChange } = useContext(FloatingPanelContext)
  return <Button asChild>
    <motion.button id="playlist-open" hidden={isOpen} aria-expanded={isOpen}
      aria-controls="playlist-panel" title="클릭해서 열기 · 끌어서 이동"
      onClick={() => onOpenChange(true)} whileTap={{ scale: .98 }}>
      {children}
    </motion.button>
  </Button>
}

export function FloatingPanelContent({ children, title }) {
  const { isOpen } = useContext(FloatingPanelContext)
  // Keep the search, focus targets and both drag anchors mounted when folded.
  // Only fade here. Scale or translate would change the grip's stage coordinates.
  return <motion.section id="playlist-panel" aria-label={title} hidden={!isOpen}
    initial={false} animate={{ opacity: isOpen ? 1 : 0 }} transition={{ duration: .13 }}>
    {children}
  </motion.section>
}
