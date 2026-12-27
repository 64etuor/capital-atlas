import { afterEach, expect, it, vi } from 'vitest'
import { readPreference, savePreference } from './preferences'

afterEach(() => vi.unstubAllGlobals())

it('keeps preferences optional when access is blocked or quota is full', () => {
  const blocked = () => {
    throw new Error('denied')
  }
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked })
  expect(readPreference('language')).toBeNull()
  expect(() => savePreference('language', 'ko')).not.toThrow()
})

it('preserves stored values when available', () => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  })
  savePreference('language', 'ko')
  expect(readPreference('language')).toBe('ko')
})
