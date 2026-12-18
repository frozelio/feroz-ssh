import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LOCALE,
  LOCALES,
  MESSAGES,
  parseLocale,
  t,
  tPlural,
  type Locale,
  type TranslationKey,
} from '@shared/i18n'
import { createBackup, readBackup } from '../src/main/connections/backup'
import { quitMessage } from '../src/main/quit-guard'
import { buildAuthConfig } from '../src/main/ssh/auth'
import { friendlyError } from '../src/main/ssh/errors'
import { createHostKeyPolicy } from '../src/main/ssh/host-key-policy'
import { KnownHosts } from '../src/main/ssh/known-hosts'
import { Prompter } from '../src/main/ssh/prompter'
import { keyTypeOf } from '../src/main/ssh/ssh-session'

function placeholdersOf(template: string): string[] {
  const found = new Set<string>()
  for (const match of template.matchAll(/\{([a-zA-Z0-9_]+)\}/g)) {
    if (match[1]) found.add(match[1])
  }
  return [...found].sort()
}

describe('i18n', () => {
  it('mantem as mesmas chaves e placeholders em todos os idiomas', () => {
    const baseKeys = Object.keys(MESSAGES[DEFAULT_LOCALE]).sort() as TranslationKey[]
    expect(baseKeys.length).toBeGreaterThan(0)

    for (const locale of LOCALES) {
      const dict = MESSAGES[locale]
      expect(Object.keys(dict).sort()).toEqual(baseKeys)

      for (const key of baseKeys) {
        expect(dict[key].trim().length).toBeGreaterThan(0)
        expect(placeholdersOf(dict[key])).toEqual(placeholdersOf(MESSAGES[DEFAULT_LOCALE][key]))
      }
    }
  })

  it('valida idiomas conhecidos e usa pt-BR como padrao', () => {
    expect(DEFAULT_LOCALE).toBe('pt-BR')
    expect(parseLocale('pt-BR')).toBe('pt-BR')
    expect(parseLocale('en')).toBe('en')
    expect(parseLocale('es')).toBe('pt-BR')
    expect(parseLocale(null)).toBe('pt-BR')
    expect(parseLocale(123)).toBe('pt-BR')
  })

  it('traduz chaves simples e interpola parametros', () => {
    expect(t('pt-BR', 'preferences.language')).toBe('Idioma')
    expect(t('en', 'preferences.language')).toBe('Language')
    expect(t('pt-BR', 'quit.confirm.one', { count: 1, app: 'feroz-ssh' })).toBe(
      'Há 1 sessão aberta. Fechar o feroz-ssh?',
    )
    expect(t('en', 'quit.confirm.one', { count: 1, app: 'feroz-ssh' })).toBe(
      'There is 1 open session. Close feroz-ssh?',
    )
  })

  it('mantem placeholder nao informado intacto e faz fallback de idioma invalido', () => {
    expect(t('en', 'quit.confirm.one', { count: 1 })).toBe(
      'There is 1 open session. Close {app}?',
    )
    expect(t('fr' as Locale, 'preferences.language')).toBe('Idioma')
  })

  it('seleciona singular e plural com tPlural', () => {
    expect(tPlural('pt-BR', 'quit.confirm.one', 'quit.confirm.other', 1, { app: 'feroz-ssh' })).toBe(
      'Há 1 sessão aberta. Fechar o feroz-ssh?',
    )
    expect(tPlural('pt-BR', 'quit.confirm.one', 'quit.confirm.other', 3, { app: 'feroz-ssh' })).toBe(
      'Há 3 sessões abertas. Fechar o feroz-ssh?',
    )
    expect(tPlural('en', 'quit.confirm.one', 'quit.confirm.other', 0, { app: 'feroz-ssh' })).toBe(
      'There are 0 open sessions. Close feroz-ssh?',
    )
  })

  it('traduz mensagens de erro e politica de SSH em ingles', async () => {
    expect(friendlyError({ code: 'ECONNREFUSED' }, 'password', 'en')).toContain('Connection refused')
    expect(friendlyError({ level: 'client-authentication' }, 'key', 'en')).toContain(
      'rejected the key',
    )
    expect(keyTypeOf(Buffer.alloc(2), 'en')).toBe('unknown')

    const authMissing = await buildAuthConfig(
      { method: 'key', keyPath: 'missing' },
      {
        locale: 'en',
        readKey: async () => {
          throw Object.assign(new Error('nope'), { code: 'ENOENT' })
        },
      },
    )
    expect(authMissing).toEqual({
      ok: false,
      code: 'key-invalid',
      error: 'Key file not found. Check the path.',
    })

    const prompter = new Prompter(() => {})
    const knownHosts = new KnownHosts('unused.json')
    const policy = createHostKeyPolicy(knownHosts, prompter, () => 'en')
    const ask = policy('SHA256:' + 'A'.repeat(43), {
      host: 'example.com',
      port: 22,
      keyType: 'ssh-ed25519',
    })
    prompter.cancelAll()
    const decision = await ask
    expect(decision).toEqual({
      accept: false,
      code: 'host-key-rejected',
      message: 'Connection cancelled: the server key was not accepted.',
    })
  })

  it('traduz quitMessage e mensagens de backup em ingles', () => {
    expect(quitMessage(1, 'en')).toBe('There is 1 open session. Close feroz-ssh?')
    expect(quitMessage(2, 'en')).toBe('There are 2 open sessions. Close feroz-ssh?')

    expect(readBackup('not json', undefined, 'en')).toEqual({
      ok: false,
      code: 'invalid',
      error: 'This file is not a valid feroz-ssh backup.',
    })

    const raw = createBackup({ folders: [], connections: [], secrets: [] }, 'secret123')
    expect(readBackup(raw, undefined, 'en')).toEqual({
      ok: false,
      code: 'need-password',
      error: 'Enter the password for this backup.',
    })
    expect(readBackup(raw, 'wrong', 'en')).toEqual({
      ok: false,
      code: 'wrong-password',
      error: 'Wrong backup password, or the file was modified.',
    })
  })
})
