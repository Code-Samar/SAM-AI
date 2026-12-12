import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from './api'
import { useAuth } from './auth'
import { HI, HI_PATTERNS } from './i18n-hi'

export type Lang = 'en' | 'hi'

let current: Lang = (() => {
  try {
    const v = localStorage.getItem('samai_lang')
    return v === 'hi' ? 'hi' : 'en'
  } catch {
    return 'en'
  }
})()

/** Translate an English UI string. English is the key, so a missing Hindi line simply
 *  shows English instead of breaking. `{name}` placeholders are filled from vars. */
export function t(s: string, vars?: Record<string, string | number>): string {
  let out = s
  if (current === 'hi' && s) {
    const core = s.trim()
    const hit = HI[s] ?? HI[core]
    if (hit) out = s === core ? hit : s.slice(0, s.indexOf(core)) + hit + s.slice(s.indexOf(core) + core.length)
    else {
      for (const [rx, fn] of HI_PATTERNS) {
        const m = rx.exec(core)
        if (m) { out = s.replace(core, fn(m)); break }
      }
    }
  }
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v))
  return out
}

export const getLang = () => current
/** BCP-47 tag for dates, numbers and speech. Hindi dates still use Indian English digits. */
export const locale = () => (current === 'hi' ? 'hi-IN' : 'en-IN')

const LangCtx = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: current, setLang: () => {} })

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setState] = useState<Lang>(current)
  const setLang = useCallback((l: Lang) => {
    current = l
    try { localStorage.setItem('samai_lang', l) } catch { /* storage off */ }
    setState(l)
    // Remember it on the account too, so the AI and the doctor know the patient's language
    api.patch('/api/auth/me', { preferred_language: l }).catch(() => {})
  }, [])
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  // After login, use the language saved on the account (without writing it back)
  const { user } = useAuth()
  const saved = user?.preferred_language
  useEffect(() => {
    if ((saved === 'hi' || saved === 'en') && saved !== current) {
      current = saved
      try { localStorage.setItem('samai_lang', saved) } catch { /* storage off */ }
      setState(saved)
    }
  }, [user?.id, saved])
  return <LangCtx.Provider value={{ lang, setLang }}>{children}</LangCtx.Provider>
}

export const useLang = () => useContext(LangCtx)

/** For components that want to re-render on language change without a remount. */
export function useT() {
  useContext(LangCtx)
  return t
}

export function LangSwitch({ light = false }: { light?: boolean }) {
  const { lang, setLang } = useLang()
  return (
    <div className={`lang-switch ${light ? 'light' : ''}`} role="group" aria-label="Language / भाषा">
      <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')} lang="en">EN</button>
      <button type="button" aria-pressed={lang === 'hi'} onClick={() => setLang('hi')} lang="hi">हिं</button>
    </div>
  )
}
