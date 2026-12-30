import { namedTraces } from './net-view'

self.onmessage = ({ data: { project, pins } }) => {
  self.postMessage(namedTraces(project, pins))
}
