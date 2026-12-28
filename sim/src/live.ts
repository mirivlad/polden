import { display } from './catalog'
import { control, intervals, type Action, type Recording } from './controls'
import { simulate } from './run'
import type { Project } from './project'
import type { Data } from './measure'

const el = (id: string) => document.getElementById(id)!
const button = (id: string) => el(id) as HTMLButtonElement
type Input = Pick<Action, 'id' | 'value'>

const buttons = new Map<string, (value: number) => void>()
function buttonKey(e: KeyboardEvent, change: (value: number) => void) {
  if (!['Space', 'Enter'].includes(e.code)) return
  e.preventDefault()
  change(e.type === 'keydown' ? 1 : 0)
}
export function wireButton(node: SVGGElement, id: string) {
  node.setAttribute('role', 'button')
  node.setAttribute('aria-label', id)
  node.setAttribute('tabindex', '0')
  const change = (value: number) => {
    if (!el('inputs').inert) buttons.get(id)?.(value)
  }
  node.onpointerdown = (e) => {
    if (e.button) return
    node.setPointerCapture(e.pointerId)
    change(1)
  }
  node.onlostpointercapture = node.onpointerup = node.onpointercancel = node.onblur = () => change(0)
  node.onkeydown = node.onkeyup = (e) => buttonKey(e, change)
}
export function controls(p: Project, enqueue: (change: Input) => void) {
  const panel = el('inputs').querySelector('section')!
  panel.replaceChildren()
  buttons.clear()
  const setters = new Map<string, (value: number) => void>()
  for (const c of p.components) {
    const range = control(c)
    if (!range) continue
    const id = c.id
    if (range.unit) {
      const label = document.createElement('label')
      label.textContent = id + (c.model === 'POT' ? ' · Положение' : ' · Датчик')
      const input = document.createElement('input')
      const out = document.createElement('output')
      input.type = 'range'
      input.min = String(range.min)
      input.max = String(range.max)
      input.step = String((range.max - range.min) / 100)
      const show = (value: number) => {
        input.value = String(value)
        out.textContent = display(value, range.unit)
      }
      input.oninput = () => {
        show(input.valueAsNumber)
        enqueue({ id, value: input.valueAsNumber })
      }
      label.append(input, out)
      panel.append(label)
      setters.set(id, show)
    } else {
      const b = document.createElement('button')
      const momentary = c.model === 'BTN'
      let current = range.value
      const show = (value: number) => {
        current = value
        b.setAttribute('aria-pressed', String(!!value))
        if (momentary)
          document.querySelector('[data-id="' + id + '"]')?.setAttribute('aria-pressed', String(!!value))
        b.textContent = id + ' · ' + (momentary ? (value ? 'Нажата' : 'Кнопка') : value ? 'Вкл' : 'Выкл')
      }
      function change(value: number) {
        if (value === current) return
        show(value)
        enqueue({ id, value })
      }
      if (momentary) {
        b.onpointerdown = (e) => {
          if (e.button !== 0) return
          b.setPointerCapture(e.pointerId)
          change(1)
        }
        b.onpointerup = b.onlostpointercapture = b.onpointercancel = b.onblur = () => change(0)
        b.onkeydown = b.onkeyup = (e) => buttonKey(e, change)
        b.onclick = (e) => {
          if (!e.detail) {
            change(1)
            change(0)
          }
        }
        buttons.set(id, change)
      } else b.onclick = () => change(1 - current)
      panel.append(b)
      setters.set(id, show)
    }
    setters.get(id)!(range.value)
  }
  if (!setters.size && !p.components.some((c) => c.model === 'HEAT'))
    panel.textContent = 'Для ручного ввода добавьте кнопку, ключ, логический вход, потенциометр или датчик.'
  return setters
}

// Wait on the main thread only between solver stops. A slow repaint never advances model time.
export function operate(
  p: Project,
  revision: number,
  plot: (data?: Data, action?: Action) => void,
  status: (message: string, error?: boolean) => void,
  leave: (recording?: Recording) => void,
) {
  const duration = p.experiments[0].stop
  const list = el('journal').querySelector('ol')!
  const note = el('live-note')
  const play = button('play'),
    advance = button('advance'),
    replay = button('replay'),
    record = button('record')
  const pending: Input[] = []
  const actions: Action[] = []
  let job: AbortController | undefined
  let paused = false
  let playback = false
  let timer = 0
  let next: (() => void) | undefined
  let setters: ReturnType<typeof controls>
  let captured: Recording | undefined
  let latest: Action | undefined

  function enqueue(change: Input) {
    const last = pending.at(-1)
    if (
      last?.id === change.id &&
      ['POT', 'SENSOR'].includes(p.components.find((c) => c.id === change.id)!.model)
    )
      pending.pop()
    if (pending.length >= intervals) return
    pending.push(change)
    note.textContent = 'В очереди · ' + pending.length
  }
  function stop() {
    clearTimeout(timer)
    job?.abort()
    job = undefined
    next?.()
    next = undefined
    latest = undefined
    pending.length = 0
  }
  function update() {
    play.textContent = !job ? '▶ Пуск' : paused ? '▶ Продолжить' : 'Ⅱ Пауза'
    advance.disabled = !!job && (!paused || !next)
    el('inputs').inert = !job || playback
    replay.disabled = !!job || !(captured ?? p.recording)
    record.disabled = !captured && !(paused && next && actions.length)
  }
  function reset() {
    stop()
    paused = false
    playback = false
    captured = undefined
    actions.length = 0
    list.replaceChildren()
    setters = controls(p, enqueue)
    el('elapsed').textContent = '0 с / ' + display(duration, 'с')
    note.textContent = p.recording
      ? 'В проекте действий · ' + p.recording.actions.length
      : 'Действия появятся после пуска.'
    plot()
    update()
    status('Интервал управления · ' + display(duration / intervals, 'с'))
  }
  function accept() {
    if (!latest) return
    const a = latest
    latest = undefined
    actions.push(a)
    if (playback) setters.get(a.id)!(a.value)
    const input = control(p.components.find((c) => c.id === a.id)!)!
    const li = document.createElement('li')
    li.textContent =
      display(a.time, 'с') + ' · ' + a.id + ' → ' + (input.unit ? display(a.value, input.unit) : a.value)
    list.append(li)
    list.scrollTop = list.scrollHeight
    note.textContent = pending.length ? 'В очереди · ' + pending.length : 'Принято · ' + actions.length
  }
  function show(data: Data) {
    const action = latest
    accept()
    el('elapsed').textContent = display(data.x.at(-1)!, 'с') + ' / ' + display(duration, 'с')
    plot(data, action)
  }
  async function begin(step: boolean, log?: Recording) {
    if (log && log.duration !== duration) {
      status('Для повтора укажите длительность ' + display(log.duration, 'с'), true)
      return
    }
    reset()
    const active = (job = new AbortController())
    paused = step
    playback = !!log
    update()
    status(log ? 'Повтор журнала' : 'Управление включено')
    try {
      const data = await simulate(p, revision, active.signal, (frame, tick, time) => {
        show(frame)
        return new Promise((resolve) => {
          next = () => {
            next = undefined
            if (active.signal.aborted) return resolve(undefined)
            const item = log ? log.actions.find((a) => a.tick === tick) : pending.shift()
            if (item) latest = { id: item.id, value: item.value, tick, time }
            update()
            resolve(latest)
          }
          if (!paused) timer = window.setTimeout(next, log ? 0 : 100)
          update()
        })
      })
      if (active !== job) return
      show(data)
      if (actions.length) captured = { duration, actions: [...actions] }
      status('Расчёт завершён' + (pending.length ? ' · Остались непринятые действия' : ''))
      note.textContent = actions.length ? 'Принято · ' + actions.length : 'Действий не было.'
    } catch (error) {
      if (active !== job) return
      plot()
      status((error as Error).message, true)
    } finally {
      if (active === job) {
        stop()
        update()
      }
    }
  }
  play.onclick = () => {
    if (!job) return void begin(false)
    paused = !paused
    clearTimeout(timer)
    if (!paused) next?.()
    update()
    status(paused ? 'Пауза на границе расчёта' : 'Расчёт продолжается')
  }
  advance.onclick = () => (job ? next?.() : void begin(true))
  replay.onclick = () => void begin(false, captured ?? p.recording)
  button('reset').onclick = reset
  button('leave').onclick = () => {
    stop()
    leave()
  }
  record.onclick = () => {
    if (p.recording && !confirm('Заменить журнал в проекте? Замена отменяется через Ctrl+Z.')) return
    stop()
    leave({ duration, actions: [...actions] })
  }
  reset()
  play.focus()
}
