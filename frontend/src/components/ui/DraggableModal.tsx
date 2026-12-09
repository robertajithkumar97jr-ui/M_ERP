import { useRef, useState, useEffect } from 'react'
import { X } from 'lucide-react'

type Props = {
  title: React.ReactNode
  onClose: () => void
  children: React.ReactNode
  maxWidth?: string
}

type ResizeDir = 'e' | 's' | 'se'

const EDGE = 8  // px from panel edge that counts as resize zone

export function DraggableModal({ title, onClose, children, maxWidth = 'max-w-lg' }: Props) {
  const [pos, setPos]   = useState<{ x: number; y: number } | null>(null)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)

  const dragging  = useRef(false)
  const resizing  = useRef<{ dir: ResizeDir; startX: number; startY: number; startW: number; startH: number } | null>(null)
  const dragOffset = useRef({ x: 0, y: 0 })
  const panelRef  = useRef<HTMLDivElement>(null)

  /* ── detect which resize direction the cursor is near ── */
  const getResizeDir = (e: React.MouseEvent | MouseEvent): ResizeDir | null => {
    const rect = panelRef.current!.getBoundingClientRect()
    const fromRight  = rect.right  - e.clientX
    const fromBottom = rect.bottom - e.clientY
    if (fromRight <= EDGE && fromBottom <= EDGE) return 'se'
    if (fromRight <= EDGE)  return 'e'
    if (fromBottom <= EDGE) return 's'
    return null
  }

  /* ── title-bar drag ── */
  const onTitleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return
    dragging.current = true
    const rect = panelRef.current!.getBoundingClientRect()
    dragOffset.current = { x: e.clientX - rect.left, y: e.clientY - rect.top }
    e.preventDefault()
  }

  /* ── panel mousedown — only intercept when on an edge, never on interactive elements ── */
  const onPanelMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, a, input, textarea, select, label, [role="button"]')) return
    const dir = getResizeDir(e)
    if (!dir) return
    e.preventDefault()
    e.stopPropagation()
    const rect = panelRef.current!.getBoundingClientRect()
    if (!pos) setPos({ x: rect.left, y: rect.top })
    resizing.current = { dir, startX: e.clientX, startY: e.clientY, startW: rect.width, startH: rect.height }
  }

  /* ── panel mousemove — update cursor when hovering edges (not over interactive elements) ── */
  const onPanelMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (resizing.current || dragging.current || !panelRef.current) return
    if ((e.target as HTMLElement).closest('button, a, input, textarea, select, label, [role="button"]')) {
      panelRef.current.style.cursor = ''
      return
    }
    const dir = getResizeDir(e)
    const cursorMap: Record<string, string> = { e: 'ew-resize', s: 'ns-resize', se: 'nwse-resize' }
    panelRef.current.style.cursor = dir ? cursorMap[dir] : ''
  }

  /* ── global mouse move / up ── */
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (dragging.current) {
        setPos({ x: e.clientX - dragOffset.current.x, y: e.clientY - dragOffset.current.y })
      }
      if (resizing.current) {
        const { dir, startX, startY, startW, startH } = resizing.current
        const dx = e.clientX - startX
        const dy = e.clientY - startY
        setSize({
          width:  (dir === 'e' || dir === 'se') ? Math.max(300, startW + dx) : startW,
          height: (dir === 's' || dir === 'se') ? Math.max(180, startH + dy) : startH,
        })
      }
    }
    const onUp = () => {
      dragging.current = false
      resizing.current = null
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup',   onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup',   onUp)
    }
  }, [])

  const panelStyle: React.CSSProperties = {
    position: 'fixed',
    ...(pos
      ? { left: pos.x, top: pos.y }
      : { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }),
    ...(size ? { width: size.width, height: size.height } : {}),
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40">
      <div
        ref={panelRef}
        className={`bg-white rounded-xl shadow-2xl flex flex-col relative ${size ? '' : `w-full ${maxWidth} max-h-[90vh]`}`}
        style={panelStyle}
        onMouseDown={onPanelMouseDown}
        onMouseMove={onPanelMouseMove}
      >
        {/* Title bar — drag handle */}
        <div
          className="flex items-center justify-between px-5 py-4 border-b cursor-move select-none flex-shrink-0"
          onMouseDown={onTitleMouseDown}
        >
          <div className="font-semibold text-gray-800 min-w-0 truncate pr-2">{title}</div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 flex-shrink-0">
            <X size={18} />
          </button>
        </div>

        {/* Scrollable content */}
        <div className="overflow-y-auto flex-1 px-5 py-4">{children}</div>

        {/* Visual resize grip — pointer-events:none so it never blocks clicks */}
        <div className="absolute bottom-1 right-1 pointer-events-none opacity-50">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path d="M11 1L1 11" stroke="#9ca3af" strokeWidth="1.5" strokeLinecap="round"/>
            <path d="M11 5L5 11" stroke="#9ca3af" strokeWidth="1.5" strokeLinecap="round"/>
            <path d="M11 9L9 11" stroke="#9ca3af" strokeWidth="1.5" strokeLinecap="round"/>
          </svg>
        </div>
      </div>
    </div>
  )
}
