# Invisible Inventory — Production Deployment Handbook

This guide details the end-to-end production deployment process for the **Invisible Inventory** system across **Supabase**, **Cloudflare Workers**, and **Vercel / Cloudflare Pages**.

---

## 🛠️ System Architecture

```mermaid
graph TD
    User([Shop Owner / Kirana]) <-->|Voice & UI| PWA[PWA Frontend\nReact 19 + Vite + Dexie]
    PWA <-->|Offline-First IndexedDB| Dexie[(Local Browser DB)]
    PWA -->|POST /parse| Worker[Cloudflare Worker\nHono API]
    Worker -->|NLP Parse| Gemini[Google Gemini 2.0 Flash]
    Worker -->|Catalog Validation| Supabase[(Supabase Postgres)]
    PWA <-->|Sync & Auth| Supabase
```

---

## 📋 Prerequisites & Accounts

Before deploying, ensure you have active accounts on:
1. [Supabase](https://supabase.com) (Database & Phone OTP Auth)
2. [Google AI Studio](https://aistudio.google.com) (Gemini API Key)
3. [Cloudflare](https://dash.cloudflare.com) (Serverless Worker API)
4. [Vercel](https://vercel.com) or [Cloudflare Pages](https://pages.cloudflare.com) (PWA Hosting)
5. [Node.js](https://nodejs.org) (v20+ recommended)

---

## 🚀 Step 1: Database & Auth Setup (Supabase)

### 1. Create a Supabase Project
1. Log into [Supabase Dashboard](https://supabase.com/dashboard) and click **New Project**.
2. Note down your **Project URL**, **anon key** (`public`), and **service_role key** (`secret`) under **Project Settings > API**.

### 2. Apply Database Schema
1. Open the **SQL Editor** in your Supabase project dashboard.
2. Copy and paste the contents of [`supabase/schema.sql`](./supabase/schema.sql).
3. Click **Run**. This will:
   - Create `vendors`, `ledger_events`, and `sku_catalog` tables.
   - Enable **Row Level Security (RLS)** across all tables.
   - Establish RLS policies restricting vendor data strictly to `auth.uid()`.
   - Setup the auto-provisioning trigger for new phone signups.
   - Populate initial SKU catalog entries.

### 3. Configure Phone Authentication
1. In Supabase Dashboard, navigate to **Authentication > Providers > Phone**.
2. Toggle **Enable Phone Provider**.
3. Choose your SMS provider (Twilio, MessageBird, Vonage, etc.) and enter credentials.
4. *(Optional for testing)*: Under **Authentication > Phone Auth**, add test phone numbers and static OTP codes (e.g. `+919876543210` with code `123456`).

---

## ⚡ Step 2: Deploy Cloudflare Worker API

The Cloudflare Worker handles Gemini AI extraction and catalog SKU normalization.

### 1. Install Dependencies & Login
Open your terminal in the repository root:
```bash
cd apps/worker
npm install
npx wrangler login
```

### 2. Configure Production Secrets
Set the production secrets in Cloudflare:
```bash
# 1. Google Gemini API Key
npx wrangler secret put GEMINI_API_KEY

# 2. Supabase Project URL (e.g. https://xyzcompany.supabase.co)
npx wrangler secret put SUPABASE_URL

# 3. Supabase Service Role Key (secret)
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
```

### 3. Deploy to Cloudflare
```bash
npx wrangler deploy
```

Once deployed, Wrangler will output your live worker URL:
```
Published invisible-inventory-worker (x.xx sec)
  https://invisible-inventory-worker.<your-subdomain>.workers.dev
```

### 4. Verify Worker Health
Test the live health check endpoint:
```bash
curl https://invisible-inventory-worker.<your-subdomain>.workers.dev/health
```
Expected response:
```json
{
  "status": "ok",
  "timestamp": "2026-08-15T11:20:00.000Z",
  "geminiConfigured": true,
  "supabaseConfigured": true
}
```

---

## 🌐 Step 3: Deploy PWA Frontend (Vercel / Cloudflare Pages)

### Option A: Deploy with Vercel (Recommended)

1. Connect your GitHub repository to [Vercel](https://vercel.com/new).
2. Configure project settings:
   - **Framework Preset**: `Vite`
   - **Root Directory**: `apps/pwa`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
3. Add **Environment Variables**:
   | Key | Value | Description |
   |---|---|---|
   | `VITE_SUPABASE_URL` | `https://<project-ref>.supabase.co` | Your Supabase API URL |
   | `VITE_SUPABASE_ANON_KEY` | `eyJhbGci...` | Supabase Public / Anon Key |
   | `VITE_WORKER_URL` | `https://invisible-inventory-worker.<subdomain>.workers.dev` | Live Cloudflare Worker URL |
4. Click **Deploy**.

---

### Option B: Deploy with Cloudflare Pages

1. In Cloudflare Dashboard, go to **Compute (Workers) > Workers & Pages > Create application > Pages > Connect to Git**.
2. Configure build settings:
   - **Root directory**: `apps/pwa`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
3. Add the three `VITE_*` environment variables in **Environment Variables**.
4. Click **Save and Deploy**.

---

## 🔒 Security & Privacy Verification (DPDP Compliance)

1. **Row Level Security (RLS)**:
   - Verify that vendors can only read, insert, and delete their own ledger events.
   - Verify that `sku_catalog` is readable to authenticated users and protected against unauthorized writes.
2. **Data Export & Right to be Forgotten**:
   - In the PWA header, click **CSV export** to test `GET /export/ledger`.
   - In the PWA header, click **Delete account** to test complete cascading data deletion via `DELETE /vendor/me`.

---

## 📱 Mobile PWA Installation Testing

1. Open your deployed frontend URL on **Google Chrome (Android)** or **Safari (iOS 16.4+)**.
2. Tap the browser menu and select **"Add to Home Screen"** or **"Install App"**.
3. Verify that the app opens in standalone window mode without browser URL bars.
4. Disconnect Wi-Fi/cellular data to verify offline capability and local Dexie IndexedDB caching.

---

## 🛠️ Local Development Quickstart

To run the monorepo locally:

```bash
# 1. Install all dependencies from root
npm install

# 2. Configure PWA local env (apps/pwa/.env.local)
cp apps/pwa/.env.example apps/pwa/.env.local

# 3. Configure Worker local env (apps/worker/.dev.vars)
cp apps/worker/.dev.vars.example apps/worker/.dev.vars

# 4. Start local PWA and Worker concurrently
npm run dev
```

- **PWA**: `http://localhost:5173`
- **Worker API**: `http://127.0.0.1:8787`
