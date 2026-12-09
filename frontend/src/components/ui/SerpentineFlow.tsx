import { Fragment, useEffect, useState } from 'react'

// ── Serpentine ("boustrophedon") flow layout ────────────────────────
//
// Lays a list out like a flow diagram instead of a plain stack or grid:
// row 1 runs left → right, the flow then drops down under the last card and
// row 2 runs right → left, row 3 left → right again, and so on — so the eye
// follows one continuous snake through the whole sequence.
//
// Used by Top-Man's My Tasks Day/Week views and the Meetings tab.

export const FLOW_ARROW_W = 34   // px reserved for the connector drawn between two cards

/**
 * Number of cards per row that fits `el`, so the snake re-flows on resize
 * instead of relying on fixed breakpoints. Pass the container element from a
 * callback ref (`ref={setEl}`) so it re-measures when the view is mounted.
 */
export function useFlowColumns(el: HTMLElement | null, minCardWidth: number, maxCols: number) {
  const [cols, setCols] = useState(maxCols)
  useEffect(() => {
    if (!el) return
    const measure = () => {
      const w = el.clientWidth
      if (!w) return
      const next = Math.max(1, Math.min(maxCols, Math.floor((w + FLOW_ARROW_W) / (minCardWidth + FLOW_ARROW_W))))
      setCols(prev => (prev === next ? prev : next))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [el, minCardWidth, maxCols])
  return cols
}

// Horizontal connector between two cards on the same row.
export function FlowArrow({ dir }: { dir: 'left' | 'right' }) {
  return (
    <div className="flex-none flex items-center justify-center text-orange-700" style={{ width: FLOW_ARROW_W }} aria-hidden>
      <svg width="26" height="10" viewBox="0 0 26 10" fill="none" style={dir === 'left' ? { transform: 'scaleX(-1)' } : undefined}>
        <path d="M1 5H17" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="3 3" />
        <path d="M16 1L25 5L16 9Z" fill="currentColor" />
      </svg>
    </div>
  )
}

// Vertical connector at the end of a row — drawn in the column shared by the
// last card of the row above and the first card of the row below.
export function FlowTurn({ cols, fromRtl }: { cols: number; fromRtl: boolean }) {
  return (
    <div className={`flex py-1 ${fromRtl ? 'flex-row-reverse' : ''}`} aria-hidden>
      {Array.from({ length: cols }, (_, i) => (
        <Fragment key={i}>
          <div className="flex-1 min-w-0 flex justify-center text-orange-700">
            {i === cols - 1 && (
              <svg width="10" height="28" viewBox="0 0 10 28" fill="none">
                <path d="M5 1V18" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="3 3" />
                <path d="M1 17L5 27L9 17Z" fill="currentColor" />
              </svg>
            )}
          </div>
          {i < cols - 1 && <div className="flex-none" style={{ width: FLOW_ARROW_W }} />}
        </Fragment>
      ))}
    </div>
  )
}

export function SerpentineFlow<T>({ items, cols, keyOf, render, isThin }: {
  items: T[]
  cols: number
  keyOf: (item: T, index: number) => React.Key
  render: (item: T, index: number) => React.ReactNode
  // Marks an item as a slim divider that sits in the gutter alongside the
  // real cards instead of taking up a card-width slot of its own — it
  // doesn't count toward `cols` when chunking rows, so cards stay packed
  // together instead of leaving blank card-sized gaps around it.
  isThin?: (item: T) => boolean
}) {
  const rows: { item: T; idx: number }[][] = []
  let current: { item: T; idx: number }[] = []
  let count = 0
  items.forEach((item, idx) => {
    current.push({ item, idx })
    if (!isThin?.(item)) count++
    if (count >= cols) {
      rows.push(current)
      current = []
      count = 0
    }
  })
  if (current.length > 0) rows.push(current)

  return (
    <div>
      {rows.map((row, ri) => {
        const rtl = ri % 2 === 1          // odd rows run right → left
        const cardCount = row.filter(r => !isThin?.(r.item)).length
        const pad = cols - cardCount      // keeps cards on a partial row card-width
        return (
          <Fragment key={ri}>
            <div className={`flex items-stretch ${rtl ? 'flex-row-reverse' : ''}`}>
              {row.map(({ item, idx }, ci) => {
                const thin = !!isThin?.(item)
                const nextThin = ci < row.length - 1 && !!isThin?.(row[ci + 1].item)
                return (
                  <Fragment key={keyOf(item, idx)}>
                    <div className={thin ? 'flex-none' : 'flex-1 min-w-0'}>{render(item, idx)}</div>
                    {ci < row.length - 1 && !thin && !nextThin && <FlowArrow dir={rtl ? 'left' : 'right'} />}
                  </Fragment>
                )
              })}
              {pad > 0 && <div className="flex-none" style={{ width: pad * FLOW_ARROW_W }} />}
              {pad > 0 && <div style={{ flex: `${pad} 1 0%`, minWidth: 0 }} />}
            </div>
            {ri < rows.length - 1 && <FlowTurn cols={cols} fromRtl={rtl} />}
          </Fragment>
        )
      })}
    </div>
  )
}
