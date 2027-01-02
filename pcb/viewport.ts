import type { Point } from './copper'
const scene = document.querySelector<SVGSVGElement>('#board')!
const field = (id: string) => document.getElementById(id) as HTMLInputElement
let fitBox: number[] = []
let zoom = 1

// All tools processing the same input sample use the same transform.
const positions = new WeakMap<MouseEvent, Point>()
export function cursor(event: MouseEvent) {
  const cached = positions.get(event)
  if (cached) return cached
  const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(scene.getScreenCTM()!.inverse())
  const position = { x, y }
  positions.set(event, position)
  return position
}
export function snap(p: Point, event: MouseEvent) {
  const step = !event.altKey && field('snap').checked ? Number(field('step').value) : 0.001
  const grid = (v: number) => +(Math.round(v / step) * step).toFixed(4)
  return { x: grid(p.x), y: grid(p.y) }
}

function setView(box: number[]) {
  // Read before changing the viewBox. A getScreenCTM() after it forces layout of every SVG element.
  const scale = Math.min(scene.clientWidth / box[2], scene.clientHeight / box[3])
  scene.setAttribute('viewBox', box.join(' '))
  field('zoom').textContent = Math.round(100 * zoom) + '%'
  const spacing = Number(field('step').value)
  field('pitch').textContent =
    (field('snap').checked ? 'Шаг ' : 'Без привязки · ') + display(spacing) + ' ' + field('units').value
  const pattern = scene.querySelector('pattern')
  if (!pattern || scale <= 0) return
  let visible = spacing
  while (scale > 0 && visible * scale < 5) visible *= 2
  for (const key of ['width', 'height']) pattern.setAttribute(key, String(visible))
  pattern.firstElementChild!.setAttribute('r', String(0.9 / scale))
}
export function fit() {
  zoom = 1
  if (fitBox.length) setView(fitBox)
}
export function grid(box: number[]) {
  fitBox = box
  if (!scene.hasAttribute('viewBox')) fit()
  else setView(scene.getAttribute('viewBox')!.split(' ').map(Number))
}
type Gesture = {
  move: (p: Point, e: PointerEvent) => void
  end: (commit: boolean, cancelled: boolean) => void
}
export function viewport(begin: (p: Point, event: PointerEvent) => Gesture | undefined) {
  let drag: Gesture | undefined,
    pan = false,
    moved = false
  let start: Point
  function stop(commit: boolean) {
    if (!drag) return
    const action = drag
    drag = undefined
    scene.classList.remove('drag')
    action.end(commit && moved, !commit)
  }
  scene.addEventListener('pointerdown', (e) => {
    if (drag || !e.isPrimary || e.button > 1) return
    moved = false
    start = { x: e.clientX, y: e.clientY }
    const p = cursor(e)
    if (pan || e.button === 1) {
      e.preventDefault()
      const { x, y, width, height } = scene.viewBox.baseVal
      const scale = scene.getScreenCTM()!.a
      drag = {
        move: (_, ev) =>
          setView([x - (ev.clientX - start.x) / scale, y - (ev.clientY - start.y) / scale, width, height]),
        end: () => {},
      }
    } else drag = begin(p, e)
    if (drag) {
      scene.setPointerCapture(e.pointerId)
      scene.classList.add('drag')
    }
  })
  scene.addEventListener('pointermove', (e) => {
    const p = cursor(e)
    field('position').textContent = 'X ' + display(p.x) + '   Y ' + display(p.y) + ' ' + field('units').value
    if (!drag || !e.isPrimary) return
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 3) moved = true
    if (moved) drag.move(p, e)
  })
  scene.addEventListener(
    'click',
    (e) => {
      if (moved) {
        e.stopImmediatePropagation()
        moved = false
      }
    },
    true,
  )
  scene.addEventListener('pointerup', (e) => {
    if (e.isPrimary) stop(true)
  })
  scene.addEventListener('lostpointercapture', () => stop(false))
  scene.addEventListener('pointercancel', () => stop(false))
  scene.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      if (drag) return
      const next = Math.max(0.25, Math.min(80, zoom * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015))))
      const k = zoom / next,
        p = cursor(e),
        { x, y, width, height } = scene.viewBox.baseVal
      zoom = next
      setView([p.x + (x - p.x) * k, p.y + (y - p.y) * k, width * k, height * k])
    },
    { passive: false },
  )
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') stop(false)
    if (e.code === 'Space' && !typing(e)) {
      e.preventDefault()
      pan = true
    }
  })
  document.addEventListener('keyup', (e) => {
    if (e.code === 'Space') pan = false
  })
  window.addEventListener('blur', () => {
    pan = false
    stop(false)
  })
  field('fit').onclick = fit
  new ResizeObserver(() => {
    if (fitBox.length && scene.hasAttribute('viewBox')) grid(fitBox)
  }).observe(scene)
  return () => !!drag
}
export function typing(e: KeyboardEvent) {
  return (
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    !!document.querySelector('dialog[open]') ||
    (e.target instanceof Element && !!e.target.closest('input,textarea,select,[contenteditable]'))
  )
}

export function focusPoint(p: Point, span = 32) {
  zoom = Math.max(0.25, Math.min(80, fitBox[2] / span))
  const w = fitBox[2] / zoom,
    h = fitBox[3] / zoom
  setView([p.x - w / 2, p.y - h / 2, w, h])
}
for (const [id, factor] of [
  ['zoom-in', 1.25],
  ['zoom-out', 0.8],
] as const)
  field(id).onclick = () => {
    const { x, y, width, height } = scene.viewBox.baseVal
    focusPoint({ x: x + width / 2, y: y + height / 2 }, width / factor)
  }
export function display(mm: number) {
  return +(field('units').value === 'mil' ? mm / 0.0254 : mm).toFixed(3)
}
