import { Check, Languages, Moon, Sun } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { languages, setLanguage, useLanguage } from './i18n'
import type { Language } from './i18n'
import { readLocal, writeLocal } from './storage'

const choices = Object.keys(languages) as Language[]

export function Preferences() {
  const { language, t } = useLanguage()
  const [light, setLight] = useState(() => readLocal('theme') === 'light')
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const options = useRef<(HTMLButtonElement | null)[]>([])
  const themeLabel = light ? t('切换至深色主题') : t('切换至浅色主题')
  const languageLabel = t('切换语言')
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#ffffff' : '#09090b')
  }, [light])
  useLayoutEffect(() => {
    if (open) options.current[choices.indexOf(language)]?.focus()
  }, [open, language])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  function close() {
    setOpen(false)
    trigger.current?.focus()
  }
  return <>
    <div className="pref-control"><button className="pref-button" type="button" aria-label={themeLabel}
      onClick={() => { setLight(!light); writeLocal('theme', light ? 'dark' : 'light') }}>
      {light ? <Moon size={18} /> : <Sun size={18} />}
    </button><span className="pref-tip" role="tooltip">{themeLabel}</span></div>
    <div className="pref-control" ref={root} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}>
      <button className="pref-button" ref={trigger} type="button" aria-label={languageLabel} aria-haspopup="menu"
        aria-controls={open ? 'language-menu' : undefined} aria-expanded={open} onClick={() => setOpen(!open)}
        onKeyDown={e => { if (['ArrowDown','ArrowUp'].includes(e.key)) { e.preventDefault(); setOpen(true) } }}>
        <Languages size={18} />
      </button>
      {!open && <span className="pref-tip" role="tooltip">{languageLabel}</span>}
      {open && <div className="language-menu" id="language-menu" role="menu" aria-label={languageLabel}
        onKeyDown={e => {
          const index = options.current.indexOf(document.activeElement as HTMLButtonElement)
          const count = choices.length
          if (e.key === 'Escape') { e.preventDefault(); close(); return }
          const next = { ArrowDown: (index + 1) % count, ArrowUp: (index + count - 1) % count, Home: 0, End: count - 1 }[e.key]
          if (next !== undefined) { e.preventDefault(); options.current[next]?.focus() }
        }}>
        {choices.map((choice, i) => <button type="button" key={choice} role="menuitemradio" aria-checked={language === choice}
          tabIndex={-1} lang={choice} ref={node => { options.current[i] = node }}
          onClick={() => { setLanguage(choice); close() }}>{languages[choice]}{choice === language && <Check size={15} />}</button>)}
      </div>}
    </div>
  </>
}
