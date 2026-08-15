import { useCallback, useEffect, useMemo, useState } from 'react'
import { db, type LedgerAction, type LedgerEvent } from '../db/inventory'
import { useSpeechRecognition } from '../hooks/useSpeechRecognition'
import { isLikelyInventory, parseTranscript } from '../lib/parse'

type LastResult =
  | { kind: 'idle' }
  | { kind: 'parsing' }
  | { kind: 'saved'; event: LedgerEvent; confidence?: number }
  | { kind: 'skipped'; reason: string }
  | { kind: 'error'; message: string }

const ACTION_LABEL: Record<LedgerAction, string> = {
  SOLD: 'Sold',
  RECEIVED: 'Received',
  RETURNED: 'Returned',
  WASTED: 'Wasted',
}

export function VoiceCapture(props: { onAfterLocalSave?: () => void }) {
  const [last, setLast] = useState<LastResult>({ kind: 'idle' })
  const [showManual, setShowManual] = useState(false)
  const [manualAction, setManualAction] = useState<LedgerAction>('SOLD')
  const [manualQuantity, setManualQuantity] = useState('1')
  const [manualSku, setManualSku] = useState('')
  const [manualNotes, setManualNotes] = useState('')

  const processUtterance = useCallback(
    async (finalTranscript: string) => {
      const transcript = finalTranscript.trim()
      if (!isLikelyInventory(transcript)) {
        setLast({ kind: 'skipped', reason: 'Noise filtered (client-side)' })
        return
      }

      setLast({ kind: 'parsing' })
      try {
        const parsed = await parseTranscript(transcript)
        const evt: LedgerEvent = {
          timestamp: Date.now(),
          action: parsed.action,
          sku: parsed.sku,
          quantity: parsed.quantity,
          transcript,
          synced: false,
          needsReview: Boolean(parsed.needsReview),
        }
        const id = await db.ledger.add(evt)
        setLast({ kind: 'saved', event: { ...evt, id }, confidence: parsed.confidence })
        props.onAfterLocalSave?.()
      } catch (e) {
        setLast({
          kind: 'error',
          message: e instanceof Error ? e.message : 'Unknown error',
        })
      }
    },
    [props.onAfterLocalSave],
  )

  const [speech, controls] = useSpeechRecognition(processUtterance, {
    debounceMs: 1200,
    initialLang: 'hi-IN',
  })

  useEffect(() => {
    let lock: WakeLockSentinel | undefined
    if (speech.isListening && 'wakeLock' in navigator) {
      void (navigator as Navigator & { wakeLock: { request: (type: string) => Promise<WakeLockSentinel> } }).wakeLock
        .request('screen')
        .then((l) => {
          lock = l
        })
        .catch(() => {
          /* ignore */
        })
    }
    return () => {
      void lock?.release()
    }
  }, [speech.isListening])

  const status = useMemo(() => {
    if (!speech.isSupported) return { tone: 'bg-amber-50 border-amber-200', text: 'Voice speech not supported on this browser (use manual entry below)' }
    if (speech.error) return { tone: 'bg-rose-50 border-rose-200', text: `Speech error: ${speech.error}` }
    if (speech.isListening) return { tone: 'bg-emerald-50 border-emerald-200', text: 'Listening in real-time…' }
    return { tone: 'bg-slate-50 border-slate-200', text: 'Tap microphone to start speaking' }
  }, [speech.error, speech.isListening, speech.isSupported])

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const qty = Number(manualQuantity)
    const sku = manualSku.trim().toUpperCase()
    if (!sku) {
      alert('Please enter a SKU')
      return
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      alert('Please enter a valid quantity')
      return
    }

    const evt: LedgerEvent = {
      timestamp: Date.now(),
      action: manualAction,
      sku,
      quantity: qty,
      transcript: manualNotes.trim() || `Manual: ${manualAction} ${qty} ${sku}`,
      synced: false,
      needsReview: false,
    }

    const id = await db.ledger.add(evt)
    setLast({ kind: 'saved', event: { ...evt, id }, confidence: 1.0 })
    setManualSku('')
    setManualNotes('')
    setShowManual(false)
    props.onAfterLocalSave?.()
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-base font-semibold">Voice Entry</h1>
          <p className="text-xs text-slate-600">Hindi, Hinglish & English voice logging</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
            defaultValue="hi-IN"
            onChange={(e) => controls.setLanguage(e.target.value)}
          >
            <option value="hi-IN">hi-IN</option>
            <option value="en-IN">en-IN</option>
            <option value="en-US">en-US</option>
          </select>
        </div>
      </div>

      <div className="mt-4 flex flex-col items-center gap-4">
        {speech.isSupported && (
          <button
            type="button"
            onClick={controls.toggle}
            className={[
              'grid h-28 w-28 place-items-center rounded-full text-3xl font-semibold shadow-lg transition-transform active:scale-95',
              speech.isListening ? 'bg-rose-600 text-white animate-pulse ring-4 ring-rose-200' : 'bg-blue-800 text-white hover:bg-blue-900',
            ].join(' ')}
            aria-pressed={speech.isListening}
            title={speech.isListening ? 'Stop listening' : 'Start listening'}
          >
            {speech.isListening ? '■' : '🎤'}
          </button>
        )}

        <div className={`w-full rounded-xl border p-3 text-xs ${status.tone}`}>
          <div className="font-semibold">{status.text}</div>
          {speech.isSupported && (
            <div className="mt-2 min-h-10 rounded-lg bg-white/80 p-2 font-mono text-[11px] text-slate-800 shadow-inner">
              {speech.transcript || 'Speak something like “teen surf excel becha”...'}
            </div>
          )}
        </div>

        <div className="w-full flex justify-between items-center text-xs">
          <button
            type="button"
            className="text-blue-800 font-medium hover:underline"
            onClick={() => setShowManual(!showManual)}
          >
            {showManual ? 'Hide manual entry' : '+ Manual text entry'}
          </button>
        </div>

        {showManual && (
          <form onSubmit={handleManualSubmit} className="w-full space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
            <div className="font-semibold text-slate-900">Manual Transaction Entry</div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] uppercase text-slate-500 font-semibold mb-1">Action</label>
                <select
                  value={manualAction}
                  onChange={(e) => setManualAction(e.target.value as LedgerAction)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium"
                >
                  <option value="SOLD">SOLD</option>
                  <option value="RECEIVED">RECEIVED</option>
                  <option value="RETURNED">RETURNED</option>
                  <option value="WASTED">WASTED</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase text-slate-500 font-semibold mb-1">Quantity</label>
                <input
                  type="number"
                  step="any"
                  min="0.1"
                  value={manualQuantity}
                  onChange={(e) => setManualQuantity(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                  required
                />
              </div>
            </div>
            <div>
              <label className="block text-[10px] uppercase text-slate-500 font-semibold mb-1">SKU Code / Name</label>
              <input
                type="text"
                placeholder="e.g. SURF-EXCEL-1KG"
                value={manualSku}
                onChange={(e) => setManualSku(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-mono"
                required
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase text-slate-500 font-semibold mb-1">Note (Optional)</label>
              <input
                type="text"
                placeholder="e.g. Customer return"
                value={manualNotes}
                onChange={(e) => setManualNotes(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
              />
            </div>
            <div className="flex gap-2 pt-1">
              <button
                type="submit"
                className="flex-1 rounded-lg bg-blue-800 py-1.5 text-xs font-semibold text-white hover:bg-blue-900"
              >
                Save Entry
              </button>
              <button
                type="button"
                onClick={() => setShowManual(false)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="w-full">
          {last.kind === 'idle' ? null : last.kind === 'parsing' ? (
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900 flex items-center gap-2">
              <span className="inline-block h-2 w-2 rounded-full bg-blue-600 animate-ping" />
              Parsing voice with AI worker…
            </div>
          ) : last.kind === 'skipped' ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              {last.reason}
            </div>
          ) : last.kind === 'error' ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              {last.message}
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs shadow-sm">
              <div className="font-semibold text-emerald-900 flex items-center justify-between">
                <span>✓ Saved locally</span>
                <span className="text-[10px] text-emerald-700 font-normal">
                  Confidence: {typeof last.confidence === 'number' ? `${(last.confidence * 100).toFixed(0)}%` : '—'}
                </span>
              </div>
              <div className="mt-1 text-emerald-900 font-mono font-medium">
                {ACTION_LABEL[last.event.action]} · {last.event.quantity} · {last.event.sku}
              </div>
              {last.event.needsReview ? (
                <div className="mt-1.5 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                  ⚠️ Review needed (Unmapped SKU)
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
