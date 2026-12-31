import { checkBoard, type Board } from './board'

// Only committed board states enter this log. Selection and viewport never do.
export class BoardHistory {
  private states: string[] = []
  private index = -1
  private saved = ''
  reset(board: Board, clean: boolean) {
    this.states = [JSON.stringify(board)]
    this.index = 0
    this.saved = clean ? this.text : ''
  }
  get text() {
    return this.states[this.index]
  }
  get dirty() {
    return this.saved !== this.text
  }
  get canUndo() {
    return this.index > 0
  }
  get canRedo() {
    return this.index + 1 < this.states.length
  }
  markSaved() {
    this.saved = this.text
  }
  record(board: Board) {
    if (JSON.stringify(board) === this.text) return false
    const text = JSON.stringify(checkBoard(board))
    if (text === this.text) return false
    this.states.splice(this.index + 1, Infinity, text)
    let size = this.states.reduce((n, state) => n + state.length, 0)
    while (this.states.length > 80 || (size > 16 * 1024 * 1024 && this.states.length > 2))
      size -= this.states.shift()!.length
    this.index = this.states.length - 1
    return true
  }
  step(direction: -1 | 1) {
    const next = this.index + direction
    if (!this.states[next]) return
    const board = checkBoard(JSON.parse(this.states[next]))
    this.index = next
    return board
  }
}
