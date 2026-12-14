import { describe, expect, it } from 'vitest'
import { primaryDateOutput, runDateOperation } from '@apex/pos-ui/android-runtime'

const local = (y: number, m: number, d: number, h = 0, mi = 0) => new Date(y, m - 1, d, h, mi).getTime()

describe('date:// runtime (DateOps.kt port)', () => {
  it('formats now and exposes the calendar parts', () => {
    const now = local(2024, 3, 9, 12, 30)
    const result = runDateOperation('now', { format: 'yyyy-MM-dd HH:mm' }, now)
    expect(result.ok).toBe(true)
    expect(result.outputs.date).toBe('2024-03-09 12:30')
    expect(result.outputs.day_of_week).toBe(6)
    expect(result.outputs.epoch_ms).toBe(now)
  })

  it('parses and rejects input', () => {
    expect(runDateOperation('parse', { value: '2024-03-09' }).outputs.epoch_ms).toBe(local(2024, 3, 9))
    const bad = runDateOperation('parse', { value: 'not a date' })
    expect(bad.ok).toBe(false)
    expect(bad.status).toBe('INVALID')
  })

  it('adds calendar units and clamps the day', () => {
    const jan31 = local(2024, 1, 31)
    const result = runDateOperation('add', { value: String(jan31), months: '1' })
    expect(result.outputs.date).toBe('2024-02-29')
    expect(runDateOperation('add', { value: String(jan31), days: '1' }).outputs.date).toBe('2024-02-01')
  })

  it('diffs and compares', () => {
    const from = local(2024, 3, 1)
    const to = local(2024, 3, 11)
    expect(runDateOperation('diff', { from: String(from), to: String(to) }).outputs.diff).toBe(10)
    expect(runDateOperation('compare', { a: String(from), b: String(to) }).outputs.relation).toBe('BEFORE')
    expect(runDateOperation('compare', { a: String(to), b: String(from) }).outputs.relation).toBe('AFTER')
  })

  it('reports the native picker as unavailable instead of inventing a date', () => {
    const result = runDateOperation('pick', { mode: 'date' })
    expect(result.ok).toBe(false)
    expect(result.status).toBe('UNAVAILABLE')
  })

  it('names the primary output per operation', () => {
    expect(primaryDateOutput('now')).toBe('date')
    expect(primaryDateOutput('parse')).toBe('epoch_ms')
    expect(primaryDateOutput('diff')).toBe('diff')
    expect(primaryDateOutput('compare')).toBe('relation')
  })
})
