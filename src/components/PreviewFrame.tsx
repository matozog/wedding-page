import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

type PreviewFrameProps = {
  // Nazwa obszaru podglądu dla czytnika ekranu.
  label: string
  // Szerokość "ekranu" podglądu w pikselach CSS - od niej zależą breakpointy
  // Tailwinda w treści. Węższy kontener zmniejsza podgląd (skala).
  width: number
  // data-theme i zmienne CSS na <html> ramki (motyw treści).
  dataTheme?: string
  rootStyle?: CSSProperties
  children: ReactNode
}

const FRAME_DOCUMENT = '<!doctype html><html lang="pl"><head><meta charset="utf-8"></head><body></body></html>'

// Arkusze strony (Vite: <style> w dev, <link> po buildzie, fonty) - ta sama
// treść wygląda w ramce tak jak na stronie.
const copyStyles = (target: Document) => {
  for (const node of document.head.querySelectorAll('style, link[rel="stylesheet"]')) {
    const clone = node.cloneNode(true) as HTMLElement
    if (node instanceof HTMLLinkElement && clone instanceof HTMLLinkElement) clone.href = node.href
    target.head.appendChild(clone)
  }
}

// Podgląd treści w ramce (iframe tego samego pochodzenia) o zadanej
// szerokości: media queries liczą się od szerokości ramki, nie okna. Treść
// to zwykłe drzewo Reacta (portal) - dostaje propsy na żywo. Tylko do
// oglądania (inert); przewijanie - kontener poza ramką.
export function PreviewFrame({ label, width, dataTheme, rootStyle, children }: PreviewFrameProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [frameDoc, setFrameDoc] = useState<Document | null>(null)
  const [content, setContent] = useState<HTMLDivElement | null>(null)
  const [available, setAvailable] = useState(width)
  const [height, setHeight] = useState(0)
  const appliedVariables = useRef<string[]>([])

  // Dostępna szerokość -> skala podglądu.
  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const update = () => setAvailable(element.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // Wysokość treści -> wysokość ramki (ramka się nie przewija).
  useEffect(() => {
    const view = frameDoc?.defaultView
    if (!content || !view) return
    const update = () => setHeight(content.offsetHeight)
    update()
    const observer = new view.ResizeObserver(update)
    observer.observe(content)
    return () => observer.disconnect()
  }, [frameDoc, content])

  // Motyw na <html> ramki; zmienne poprzedniego motywu są usuwane.
  const styleSignature = JSON.stringify(rootStyle ?? {})
  useLayoutEffect(() => {
    if (!frameDoc) return
    const root = frameDoc.documentElement

    if (dataTheme) {
      root.dataset.theme = dataTheme
    } else {
      delete root.dataset.theme
    }

    for (const name of appliedVariables.current) root.style.removeProperty(name)
    const entries = Object.entries(rootStyle ?? {}) as [string, string][]
    for (const [name, value] of entries) root.style.setProperty(name, value)
    appliedVariables.current = entries.map(([name]) => name)
    // styleSignature opisuje rootStyle w całości
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameDoc, dataTheme, styleSignature])

  const scale = available > 0 ? Math.min(1, available / width) : 1

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={label}
      tabIndex={0}
      className="h-full overflow-y-auto overflow-x-hidden rounded-lg border bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="mx-auto overflow-hidden bg-background shadow-sm" style={{ width: width * scale, height: height * scale }}>
        <iframe
          title={label}
          srcDoc={FRAME_DOCUMENT}
          tabIndex={-1}
          aria-hidden="true"
          className="block origin-top-left border-0"
          style={{ width, height, transform: scale < 1 ? `scale(${scale})` : undefined }}
          onLoad={(event) => {
            const doc = event.currentTarget.contentDocument
            if (!doc) return
            copyStyles(doc)
            doc.documentElement.style.overflow = 'hidden'
            setFrameDoc(doc)
          }}
        />
      </div>
      {frameDoc &&
        createPortal(
          <div ref={setContent} inert>
            {children}
          </div>,
          frameDoc.body
        )}
    </div>
  )
}
