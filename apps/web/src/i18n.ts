import { useSyncExternalStore } from 'react'
import english from './locales/en.json'
import traditional from './locales/zh-TW.json'
import { readLocal, writeLocal } from './storage'

export const languages = { 'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English' } as const
export type Language = keyof typeof languages
const catalogs: Record<Language, Record<string, string>> = { 'zh-CN': {}, 'zh-TW': traditional, en: english }
const listeners = new Set<() => void>()
function supported(value: string | null): Language {
  return value === 'zh-TW' || value === 'en' ? value : 'zh-CN'
}
let current = supported(readLocal('language'))
document.documentElement.lang = current

export function setLanguage(language: Language) {
  writeLocal('language', language)
  current = language
  document.documentElement.lang = language
  listeners.forEach(notify => notify())
}

export const getLanguage = () => current
function message(language: Language, source: string, values: (string | number)[]) {
  const catalog = catalogs[language]
  const result = Object.hasOwn(catalog, source) ? catalog[source] : source
  return values.length ? result.replace(/\{(\d+)\}/g, (token, n) => String(values[n] ?? token)) : result
}
export function translate(source: string, ...values: (string | number)[]) {
  return message(current, source, values)
}
function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => { listeners.delete(notify) }
}
export function useLanguage() {
  const language = useSyncExternalStore(subscribe, getLanguage)
  return { language, t: (source: string, ...values: (string | number)[]) => message(language, source, values) }
}
