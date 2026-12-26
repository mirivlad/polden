import { check, serialize, type Project } from './project'
const prefix = 'polden-sim:1:'
let key = ''
export function detach() {
  key = ''
}
export function checkpoint(project: Project) {
  if (!key) key = prefix + crypto.randomUUID()
  const text = serialize(project)
  localStorage.setItem(key, JSON.stringify({ time: Date.now(), text }))
}
export function drafts() {
  return Object.keys(localStorage)
    .filter((k) => k.startsWith(prefix))
    .map((key) => {
      try {
        const { text, time } = JSON.parse(localStorage.getItem(key)!)
        return { key, time: Number(time), project: check(JSON.parse(text)), text: String(text) }
      } catch {
        return { key, time: 0, project: null, text: localStorage.getItem(key) ?? '' }
      }
    })
    .sort((a, b) => b.time - a.time)
}
