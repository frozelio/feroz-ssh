import { describe, expect, it } from 'vitest'
import { clipboardShortcut } from '../src/renderer/src/clipboard-keys'

const keys = (code: string, shiftKey = true, altKey = false) => ({
  code,
  ctrlKey: true,
  shiftKey,
  altKey,
  metaKey: false,
})

describe('clipboardShortcut', () => {
  it('reconhece copiar e colar', () => {
    expect(clipboardShortcut(keys('KeyC'))).toBe('copy')
    expect(clipboardShortcut(keys('KeyV'))).toBe('paste')
  })

  it('deixa Ctrl+C, Ctrl+V e AltGr para o terminal', () => {
    expect(clipboardShortcut(keys('KeyC', false))).toBeNull()
    expect(clipboardShortcut(keys('KeyV', false))).toBeNull()
    expect(clipboardShortcut(keys('KeyC', true, true))).toBeNull()
  })
})
