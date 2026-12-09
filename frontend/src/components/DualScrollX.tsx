import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

const INTERACTIVE_SELECTOR = 'input, textarea, select, button, a, [contenteditable="true"], [role="button"]'

type SyncGroup = { register: (el: HTMLDivElement) => () => void; scrollWidth: number }

const SyncContext = createContext<SyncGroup | null>(null)

/**
 * Wraps a wide table (or any wide content) with synced horizontal scrollbars
 * both above and below it, so users don't have to scroll to the bottom of a
 * long table just to find the scrollbar. Also lets the mouse click-and-drag
 * anywhere on the content to pan it sideways, so users aren't forced to
 * precisely grab the thin scrollbar track.
 *
 * Extra scrollbars can be placed anywhere inside `children` — e.g. as a row
 * partway down a long table — with <DualScrollXBar colSpan={n} />; they stay
 * in sync with the top/bottom bars and the content itself.
 */
export default function DualScrollX({ children, className = '' }: { children: ReactNode; className?: string }) {
  const topRef = useRef<HTMLDivElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const [scrollWidth, setScrollWidth] = useState(0)
  const drag = useRef<{ startX: number; startScrollLeft: number; dragged: boolean } | null>(null)
  const [isDragging, setIsDragging] = useState(false)

  const bars = useRef<Set<HTMLDivElement>>(new Set())
  const syncing = useRef(false)

  useEffect(() => {
    const el = bottomRef.current
    if (!el) return
    const update = () => setScrollWidth(el.scrollWidth)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  })

  const register = (el: HTMLDivElement): (() => void) => {
    bars.current.add(el)
    const onScroll = () => {
      if (syncing.current) return
      syncing.current = true
      bars.current.forEach(other => { if (other !== el) other.scrollLeft = el.scrollLeft })
      syncing.current = false
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      bars.current.delete(el)
      el.removeEventListener('scroll', onScroll)
    }
  }

  useEffect(() => {
    const cleanups = [topRef.current, bottomRef.current]
      .filter((el): el is HTMLDivElement => !!el)
      .map(register)
    return () => cleanups.forEach(fn => fn())
  }, [])

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return
    const el = bottomRef.current
    if (!el || el.scrollWidth <= el.clientWidth) return
    if ((e.target as HTMLElement).closest(INTERACTIVE_SELECTOR)) return
    drag.current = { startX: e.clientX, startScrollLeft: el.scrollLeft, dragged: false }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    const el = bottomRef.current
    if (!d || !el) return
    const delta = e.clientX - d.startX
    if (!d.dragged && Math.abs(delta) < 4) return
    if (!d.dragged) {
      d.dragged = true
      setIsDragging(true)
      el.setPointerCapture(e.pointerId)
    }
    e.preventDefault()
    el.scrollLeft = d.startScrollLeft - delta
  }

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (d?.dragged) {
      bottomRef.current?.releasePointerCapture(e.pointerId)
    }
    drag.current = null
    setIsDragging(false)
  }

  return (
    <SyncContext.Provider value={{ register, scrollWidth }}>
      <div className={className}>
        <div ref={topRef} className="dualscrollx-bar overflow-x-auto overflow-y-hidden h-3">
          <div style={{ width: scrollWidth, height: 1 }} />
        </div>
        <div
          ref={bottomRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className={`overflow-x-auto ${isDragging ? 'cursor-grabbing select-none' : ''}`}
        >
          {children}
        </div>
      </div>
    </SyncContext.Provider>
  )
}

// A horizontal scrollbar that stays synced with its DualScrollX ancestor's
// top/bottom bars. Meant to be dropped inside a <table> as its own <tr> — a
// scrollbar partway down a long table, not just at the very top and bottom.
export function DualScrollXBar({ colSpan }: { colSpan: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const group = useContext(SyncContext)

  useEffect(() => {
    if (!group || !ref.current) return
    return group.register(ref.current)
  }, [group])

  return (
    <tr>
      <td colSpan={colSpan} className="p-0 bg-white border-b border-gray-100">
        <div ref={ref} className="dualscrollx-bar overflow-x-auto overflow-y-hidden h-3">
          <div style={{ width: group?.scrollWidth ?? 0, height: 1 }} />
        </div>
      </td>
    </tr>
  )
}
