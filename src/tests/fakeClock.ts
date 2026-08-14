/**
 * fakeClock.ts — deterministic clock + timer for engine tests.
 *
 * Not a test file itself (vitest only picks up `*.test.ts`).
 *
 * The whole point is to be able to deliver callbacks LATE on purpose. A real
 * browser does this constantly (backgrounded tab, screen off, GC pause, audio
 * decode); if the engine only ever sees a punctual timer, the drift-free
 * scheduling is never actually exercised.
 */

import type { Clock, TimerHandle } from '../engine/workoutState'

interface FakeTimer {
  id: number
  /** When the engine asked to be woken. */
  fireAt: number
  callback: () => void
}

export class FakeClock implements Clock {
  current: number
  /** How many callbacks have been delivered. */
  wakeCount = 0

  /**
   * Extra ms between the requested wake time and the actual delivery.
   * Called with the 1-based wake ordinal and the requested time.
   */
  lateness: (wakeIndex: number, requestedAt: number) => number = () => 0

  private nextId = 1
  private timers = new Map<number, FakeTimer>()

  constructor(startAt = 0) {
    this.current = startAt
  }

  now(): number {
    return this.current
  }

  setTimer(callback: () => void, delayMs: number): TimerHandle {
    const id = this.nextId
    this.nextId += 1
    this.timers.set(id, { id, fireAt: this.current + Math.max(0, delayMs), callback })
    return id
  }

  clearTimer(handle: TimerHandle): void {
    this.timers.delete(handle as number)
  }

  get pendingCount(): number {
    return this.timers.size
  }

  private earliest(): FakeTimer | null {
    let best: FakeTimer | null = null
    for (const t of this.timers.values()) {
      if (best === null || t.fireAt < best.fireAt || (t.fireAt === best.fireAt && t.id < best.id)) {
        best = t
      }
    }
    return best
  }

  /** Advance the clock to `target`, delivering every timer due before it. */
  runUntil(target: number, maxIterations = 100_000): void {
    for (let i = 0; i < maxIterations; i += 1) {
      const next = this.earliest()
      if (!next) break
      const deliverAt = next.fireAt + this.lateness(this.wakeCount + 1, next.fireAt)
      if (deliverAt > target) break
      this.timers.delete(next.id)
      this.wakeCount += 1
      this.current = Math.max(this.current, deliverAt)
      next.callback()
    }
    this.current = Math.max(this.current, target)
  }

  advance(ms: number, maxIterations = 100_000): void {
    this.runUntil(this.current + ms, maxIterations)
  }

  /** Deliver every pending timer, however far in the future, until none remain. */
  runAll(maxIterations = 100_000): void {
    for (let i = 0; i < maxIterations; i += 1) {
      const next = this.earliest()
      if (!next) return
      const deliverAt = next.fireAt + this.lateness(this.wakeCount + 1, next.fireAt)
      this.timers.delete(next.id)
      this.wakeCount += 1
      this.current = Math.max(this.current, deliverAt)
      next.callback()
    }
    throw new Error('FakeClock.runAll hit the iteration cap — timer loop?')
  }
}

/** Minimal in-memory `StorageLike` for the storage tests. */
export class MemoryStorage {
  private map = new Map<string, string>()

  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null
  }

  setItem(key: string, value: string): void {
    this.map.set(key, String(value))
  }

  removeItem(key: string): void {
    this.map.delete(key)
  }

  get size(): number {
    return this.map.size
  }

  keys(): string[] {
    return [...this.map.keys()]
  }
}
