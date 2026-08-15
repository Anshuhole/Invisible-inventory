import { GoogleGenerativeAI } from '@google/generative-ai'
import type { Env } from './env'
import type { ParsedShape } from './skuNormalize'

const SYSTEM_PROMPT = `
You are an inventory assistant for Indian Kirana shops.
Extract:
1. action: one of ["SOLD", "RECEIVED", "RETURNED", "WASTED"] (default to "SOLD" if unclear)
2. quantity: positive number (default to 1 if unclear)
3. sku: product SKU code in uppercase (e.g. SURF-EXCEL-1KG, LIFEBUOY-RED-75G, PARLEG-100G, or UNKNOWN if uncertain)
4. confidence: float between 0.0 and 1.0

Handle Hindi, Tamil, Telugu, Marathi, Hinglish, and English transcripts.
Common mappings:
- 'surf excel' -> SURF-EXCEL-1KG
- 'lal sabun' / 'lifebuoy' -> LIFEBUOY-RED-75G
- 'parle-g' / 'parle biscuit' -> PARLEG-100G

Return ONLY valid JSON matching this schema:
{
  "action": "SOLD" | "RECEIVED" | "RETURNED" | "WASTED",
  "quantity": number,
  "sku": string,
  "confidence": number
}
`

function cleanJsonText(raw: string): string {
  let text = raw.trim()
  if (text.startsWith('```')) {
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim()
  }
  return text
}

export async function parseUtterance(env: Env, transcript: string): Promise<ParsedShape> {
  const key = env.GEMINI_API_KEY ?? ''
  if (!key) {
    throw new Error('GEMINI_API_KEY is not configured')
  }

  const genAI = new GoogleGenerativeAI(key)
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.0-flash',
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.1,
      maxOutputTokens: 200,
    },
  })

  const result = await model.generateContent([SYSTEM_PROMPT, transcript])
  const text = cleanJsonText(result.response.text())
  const rawObj = JSON.parse(text) as Record<string, unknown>

  const allowedActions = ['SOLD', 'RECEIVED', 'RETURNED', 'WASTED'] as const
  const rawAction = String(rawObj.action ?? 'SOLD').toUpperCase()
  const action = (allowedActions.includes(rawAction as any) ? rawAction : 'SOLD') as ParsedShape['action']

  const rawQty = Number(rawObj.quantity)
  const quantity = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1

  const sku = String(rawObj.sku ?? 'UNKNOWN').trim().toUpperCase()
  const rawConf = Number(rawObj.confidence)
  const confidence = Number.isFinite(rawConf) ? Math.min(Math.max(rawConf, 0), 1) : 0.85

  return {
    action,
    quantity,
    sku,
    confidence,
  }
}
