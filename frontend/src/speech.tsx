import { useEffect, useRef, useState } from 'react'
import { Mic, MicOff } from 'lucide-react'
import { getLang, t } from './i18n'

/* The browser's own speech recognition (Chrome, Edge, Safari, Samsung Internet).
   Audio goes to the browser maker's speech service, not to SAM AI's server. */
type SR = {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number
  start: () => void; stop: () => void; abort: () => void
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}
const Recognition: (new () => SR) | undefined =
  typeof window !== 'undefined'
    ? ((window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR }).SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: new () => SR }).webkitSpeechRecognition)
    : undefined

export const speechSupported = () => !!Recognition

export type SpeechLang = 'hi-IN' | 'en-IN'

const ERRORS: Record<string, string> = {
  'not-allowed': 'Microphone permission was blocked. Allow the microphone for this site in your browser settings.',
  'service-not-allowed': 'Microphone permission was blocked. Allow the microphone for this site in your browser settings.',
  'no-speech': "We didn't hear anything. Tap the mic and speak again.",
  'audio-capture': 'No microphone was found on this device.',
  network: 'Voice typing needs an internet connection.',
}

/**
 * Mic button that types what the person says into a text box.
 * `value` is the box's current text; `onText` receives the box text with the speech added.
 * Hindi speech comes out in Devanagari, which the symptom engine understands.
 */
export function MicButton({ value, onText, className = '', compact = false }: {
  value: string; onText: (s: string) => void; className?: string; compact?: boolean
}) {
  const [listening, setListening] = useState(false)
  const [lang, setLang] = useState<SpeechLang>(getLang() === 'hi' ? 'hi-IN' : 'en-IN')
  const [error, setError] = useState<string | null>(null)
  const [interim, setInterim] = useState('')
  const rec = useRef<SR | null>(null)
  const base = useRef('')
  const valueRef = useRef(value)
  valueRef.current = value

  useEffect(() => () => rec.current?.abort(), [])

  if (!Recognition) {
    return compact ? null : <p className="tiny muted mic-unsupported">{t('Voice typing works in Chrome, Edge and Safari.')}</p>
  }

  function start() {
    setError(null)
    const r = new Recognition!()
    r.lang = lang
    r.interimResults = true
    r.continuous = true
    r.maxAlternatives = 1
    base.current = valueRef.current.trim() ? valueRef.current.trimEnd() + ' ' : ''
    let finalText = ''
    r.onresult = (e) => {
      let live = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]
        if (res.isFinal) finalText += res[0].transcript.trim() + ' '
        else live += res[0].transcript
      }
      setInterim(live)
      onText((base.current + finalText).trimEnd())
    }
    r.onerror = (e) => {
      if (e.error !== 'aborted') setError(ERRORS[e.error] ?? t('Voice typing stopped. Please try again.'))
    }
    r.onend = () => { setListening(false); setInterim('') }
    rec.current = r
    try {
      r.start()
      setListening(true)
    } catch {
      setError(t('Voice typing stopped. Please try again.'))
    }
  }

  function stop() {
    rec.current?.stop()
  }

  return (
    <div className={`mic ${listening ? 'on' : ''} ${compact ? 'compact' : ''} ${className}`}>
      <button type="button" className="mic-btn" onClick={listening ? stop : start}
        aria-pressed={listening} aria-label={listening ? t('Stop voice typing') : t('Speak your symptoms')}
        title={listening ? t('Stop voice typing') : t('Speak your symptoms')}>
        {listening ? <MicOff size={compact ? 17 : 18} /> : <Mic size={compact ? 17 : 18} />}
        {!compact && <span>{listening ? t('Listening… tap to stop') : t('Speak')}</span>}
        {listening && <span className="mic-wave" aria-hidden><i /><i /><i /><i /></span>}
      </button>
      {!compact && (
        <div className="mic-lang" role="group" aria-label={t('Speaking language')}>
          <button type="button" aria-pressed={lang === 'hi-IN'} disabled={listening} onClick={() => setLang('hi-IN')} lang="hi">हिंदी</button>
          <button type="button" aria-pressed={lang === 'en-IN'} disabled={listening} onClick={() => setLang('en-IN')}>English</button>
        </div>
      )}
      {listening && interim && <span className="mic-interim" aria-live="polite">{interim}</span>}
      {error && <span className="mic-error" role="alert">{t(error)}</span>}
    </div>
  )
}
