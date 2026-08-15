import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { parseUtterance } from './gemini'
import type { Env } from './env'
import { normalizeSkuWithCatalog } from './skuNormalize'
import { createAdmin, getUserFromAuthHeader } from './supabaseAdmin'
import { toCsvCell } from './csv'

const app = new Hono<{ Bindings: Env }>()

app.use(
  '*',
  cors({
    origin: '*',
    allowHeaders: ['Content-Type', 'Authorization'],
    allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    maxAge: 86400,
  }),
)

app.onError((err, c) => {
  console.error('Unhandled Worker error:', err)
  return c.json({ error: err.message || 'Internal server error' }, 500)
})

app.get('/', (c) => c.text('Invisible Inventory Worker: OK'))

app.get('/health', (c) =>
  c.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    geminiConfigured: Boolean(c.env.GEMINI_API_KEY),
    supabaseConfigured: Boolean(c.env.SUPABASE_URL && c.env.SUPABASE_SERVICE_ROLE_KEY),
  }),
)

app.post('/parse', async (c) => {
  const body = await c.req.json<{ transcript?: string }>().catch(() => ({}))
  let transcript = (body.transcript ?? '').trim()
  if (!transcript) return c.json({ error: 'Missing transcript' }, 400)

  // Cap max length to prevent abuse
  if (transcript.length > 500) {
    transcript = transcript.slice(0, 500)
  }

  if (!c.env.GEMINI_API_KEY) {
    const normalized = await normalizeSkuWithCatalog(c.env, transcript, {
      action: 'SOLD',
      quantity: 1,
      sku: 'UNKNOWN',
      confidence: 0.01,
    })
    return c.json({
      ...normalized,
      note: 'Set GEMINI_API_KEY to enable Gemini parsing',
    })
  }

  try {
    const parsed = await parseUtterance(c.env, transcript)
    const normalized = await normalizeSkuWithCatalog(c.env, transcript, parsed)
    return c.json(normalized)
  } catch (err) {
    console.error('Gemini parsing error:', err)
    // Resilient fallback: return an UNKNOWN entry needing review rather than 500 crash
    const fallback = await normalizeSkuWithCatalog(c.env, transcript, {
      action: 'SOLD',
      quantity: 1,
      sku: 'UNKNOWN',
      confidence: 0.1,
    })
    return c.json({
      ...fallback,
      note: 'Parsed with heuristic fallback (Gemini unavailable or error)',
    })
  }
})

app.get('/export/ledger', async (c) => {
  if (!c.env.SUPABASE_URL || !c.env.SUPABASE_SERVICE_ROLE_KEY) {
    return c.json({ error: 'Supabase not configured on worker' }, 503)
  }
  const user = await getUserFromAuthHeader(c.env, c.req.header('Authorization'))
  if (!user) return c.json({ error: 'Unauthorized' }, 401)

  const admin = createAdmin(c.env)
  const { data, error } = await admin
    .from('ledger_events')
    .select('id,occurred_at,action,sku,quantity,transcript')
    .eq('vendor_id', user.id)
    .order('occurred_at', { ascending: true })

  if (error) return c.json({ error: error.message }, 500)

  const rows = data ?? []
  const lines = [
    'id,occurred_at,action,sku,quantity,transcript',
    ...rows.map((r) =>
      [
        r.id,
        r.occurred_at,
        r.action,
        r.sku,
        String(r.quantity),
        toCsvCell((r.transcript ?? '').replace(/\r\n/g, '\n')),
      ].join(','),
    ),
  ]

  return new Response(lines.join('\n'), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="invisible-inventory-ledger.csv"',
    },
  })
})

app.delete('/vendor/me', async (c) => {
  if (!c.env.SUPABASE_URL || !c.env.SUPABASE_SERVICE_ROLE_KEY) {
    return c.json({ error: 'Supabase not configured on worker' }, 503)
  }
  const user = await getUserFromAuthHeader(c.env, c.req.header('Authorization'))
  if (!user) return c.json({ error: 'Unauthorized' }, 401)

  const admin = createAdmin(c.env)
  await admin.from('ledger_events').delete().eq('vendor_id', user.id)
  await admin.from('vendors').delete().eq('id', user.id)
  const { error } = await admin.auth.admin.deleteUser(user.id)
  if (error) return c.json({ error: error.message }, 500)
  return c.body(null, 204)
})

export default app
