# OmniConnect — Multi-Platform Social Inbox

> **Urgent Hire Contract Technical Assessment Deliverable**  
> **Ref:** CXT-HR-TA-2026-01 · Creativex Media (Pvt) Ltd  
> **Target Position:** Full-Stack Software Engineer (React, TypeScript & Cloud)  

OmniConnect is a multi-tenant customer engagement platform unifying direct messages and social comments across **Facebook Pages & Messenger**, **Instagram Professional**, and **WhatsApp Business Cloud API**, backed by **Supabase** (Auth, PostgreSQL with strict Row-Level Security, Private Storage, and Edge Functions) and a **React 19 + TypeScript SPA**.

---

## 📋 Mandatory Submission Deliverables

1. **Live Hosted URL**: [Your Deployed Application URL]  
   *(Backed by Supabase Auth, PostgreSQL RLS, and Deno Edge Functions)*
2. **Technical Proposal**: See [TECHNICAL_PROPOSAL.md](TECHNICAL_PROPOSAL.md) covering all 6 mandatory architecture and 3-month production migration roadmap sections.
3. **Repository Source**: Clean Git repository with schema migrations, zero client-exposed secrets, passing test suites, and strict RLS.

---

## 🔒 Security & Architecture Highlights

* **Zero Client-Side Token Exposure**:
  `META_APP_SECRET`, `META_VERIFY_TOKEN`, Page Access Tokens, and WhatsApp System User Tokens are stored exclusively in `public.provider_credentials` (RLS enabled, all anon and authenticated access revoked). Tokens are manipulated solely by Supabase Edge Functions with `service_role`.
* **Timing-Safe Webhook HMAC Verification**:
  Inbound Meta webhooks (`/functions/v1/meta-webhook`) verify `x-hub-signature-256` against the raw, unparsed request stream using `crypto.subtle.verify` (constant-time comparison).
* **Strict Multi-Tenant Row-Level Security**:
  All client queries are scoped to the authenticated user's workspace membership and role (`admin`, `marketing`, `agent`, `analyst`). Support agents can read and reply only to assigned conversations. Analysts have read-only access.
* **Webhook Idempotency & Send Deduplication**:
  Incoming webhooks are deduplicated via `webhook_events` on `(account_id, external_message_id)`. Outbound replies enforce a server-side lock in `send_operations` with an idempotency key (`operation_id`).
* **24-Hour Customer Service Reply Window**:
  Free-form direct messages verify `now - lastInboundAt < 24h` both in the React UI and on the server Edge Function before calling Meta Graph API.

---

## 🚀 Quick Start (Local Development)

### 1. Prerequisites
* Node.js 22+
* npm

### 2. Install & Verify Test Suite
```bash
# Install dependencies
npm install

# Run database, RLS, HMAC signature, and 24h reply window tests
npm test

# Build production bundle
npm run build
```

All 29 tests run against an in-memory PostgreSQL engine (`@electric-sql/pglite`) executing the actual SQL migrations and RLS policies from `supabase/migrations/`.

---

## ⚙️ Environment Configuration

### Frontend (`.env.local`)
Copy `.env.example` to `.env.local`:
```env
VITE_SUPABASE_URL=https://your-supabase-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_your_key_here
```
*(Notice: Never place any server secrets or Meta App Secrets in `VITE_*` variables).*

### Supabase Edge Functions Secrets
Configure in your Supabase project dashboard or via CLI:
```env
APP_URL=https://your-app-domain.com/
APP_ORIGIN=https://your-app-domain.com
META_APP_ID=your_meta_app_id
META_APP_SECRET=your_meta_app_secret
META_GRAPH_VERSION=v27.0
META_LOGIN_CONFIG_ID=optional_business_login_config_id
META_WHATSAPP_CONFIG_ID=optional_whatsapp_config_id
META_VERIFY_TOKEN=your_random_webhook_verify_token
```

---

## 📱 Reviewer Sign-In & Verification Guide

### 1. Application Sign-In
* **Email/Password**: Create an account with any valid email and password (minimum 6 characters).
* **Continue with Facebook**: Direct one-click login authenticated via Supabase Auth (`provider: 'facebook'`).
* **Interactive Demo**: Click **"Open demo workspace"** on the login screen to explore the UI immediately with synthetic data.

### 2. Connecting Social Channels
Navigate to **Workspace > Connected Accounts**:
* **Facebook Pages & Messenger**: Click **"Connect with Facebook"** to launch Meta OAuth with Page scopes (`pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `pages_manage_messages`, `pages_read_user_content`). Edge Functions exchange the code for a 60-day long-lived token.
* **Instagram Professional**: Click **"Connect with Instagram"** to discover linked `instagram_business_account` entities via managed Facebook Pages.
* **WhatsApp Business Cloud API (Embedded Signup)**: Click **"Connect WhatsApp via Meta"** to launch the Meta WhatsApp Embedded Signup modal.
* **Meta Sandbox Test Number (Verification Fallback)**:
  Because full WhatsApp Embedded Signup requires verified Meta Business Provider status, use the **Meta Sandbox Fallback** form to input your Developer Sandbox Phone Number ID and Temporary/System Access Token. The Edge Function verifies the number against Graph API and connects it for live testing.

---

## 📁 Repository Structure

```
omniconnect/
├── .github/workflows/ci.yml       # GitHub Actions CI verifying build & tests
├── docs/                          # Architecture & deployment references
├── src/                           # React 19 + TypeScript Application
│   ├── Accounts.tsx               # Direct OAuth & WhatsApp Sandbox Fallback UI
│   ├── auth.ts                    # Supabase Auth (Email + Continue with Facebook)
│   ├── main.tsx                   # Shell, Navigation, Inbox & Message Detail
│   ├── media.tsx                  # Attachment validation & rendering (30MB guard)
│   ├── state.tsx                  # Workspace context & foreground sync
│   ├── supabase.ts                # Supabase SDK client & RPC invoker
│   └── types.ts                   # Domain interfaces (Conversation, Message, Account)
├── supabase/
│   ├── functions/                 # Deno / TypeScript Edge Functions
│   │   ├── meta-webhook/          # Raw HMAC SHA-256 webhook ingestion & dedup
│   │   ├── oauth-callback/        # Short-to-long token exchange & asset saving
│   │   ├── social/                # Outbound replies, send lock & sandbox connect
│   │   └── _shared/               # Core security, timing-safe crypto, and media
│   └── migrations/                # PostgreSQL DDL, strict RLS & RPCs
│       ├── 202611270001_barracks.sql
│       ├── 202611270002_imported_reply_state.sql
│       └── 202611300001_webhook_events_and_omniconnect.sql
├── tests/                         # Vitest unit & in-memory PostgreSQL RLS tests
├── TECHNICAL_PROPOSAL.md          # 6-Part Architectural & Firebase Migration Proposal
├── package.json
└── vite.config.ts
```

---
*OmniConnect Multi-Platform Social Inbox · Creativex Media (Pvt) Ltd*
