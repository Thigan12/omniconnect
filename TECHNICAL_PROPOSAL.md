# OmniConnect – Architecture & Production Technical Proposal
**Ref:** CXT-HR-TA-2026-01  
**Target System:** OmniConnect (Multi-Tenant Unified Social Inbox)  
**Author:** Candidate Software Engineer  
**Organization:** Creativex Media (Pvt) Ltd / Creativex Technology  

---

## 1. System Architecture & Data Flow

OmniConnect unifies customer conversations across Facebook Pages, Messenger, Instagram Professional, and WhatsApp Business Cloud API into a single, high-reliability engagement platform.

### 1.1 Architectural Component Boundaries

```mermaid
graph TD
    subgraph Client Tier ["Client Tier (React 19 + TypeScript SPA)"]
        UI["Vite + React UI<br/>(Light Theme, Accessible)"]
        State["State Manager / React Query<br/>(10s foreground refresh)"]
        FB_SDK["Meta JS SDK<br/>(WhatsApp Embedded Signup)"]
    end

    subgraph Auth Tier ["Identity & Tenancy"]
        SupaAuth["Supabase Auth<br/>(Email/Password & Facebook OAuth)"]
        TenantGuard["Workspace Context<br/>(workspaces & workspace_members)"]
    end

    subgraph Backend Tier ["Supabase Edge Functions (Deno / TypeScript)"]
        Func_OAuth["oauth-callback<br/>(Short-to-Long Token Exchange)"]
        Func_Social["social<br/>(Outbound API, Send Lock, Sandbox Fallback)"]
        Func_Webhook["meta-webhook<br/>(Raw HMAC SHA-256, Ingestion)"]
    end

    subgraph Data Tier ["PostgreSQL 15 + Storage (Strict RLS)"]
        DB_Public["public.workspaces<br/>public.workspace_members<br/>public.records (conversations, messages)"]
        DB_Secret["public.provider_credentials<br/>public.oauth_states<br/>public.send_operations<br/>public.webhook_events"]
        Storage["Storage Bucket: message-media<br/>(Private, 30MB limit)"]
    end

    subgraph Meta Tier ["Meta Cloud Infrastructure"]
        GraphAPI["Meta Graph API (v27.0)<br/>(/me/accounts, /messages, /comments)"]
        WABA["WhatsApp Cloud API<br/>(/v27.0/PHONE_NUMBER_ID/messages)"]
        MetaWebhook["Meta Webhook Dispatcher<br/>(Signed POST with x-hub-signature-256)"]
    end

    %% Client Interactions
    UI -->|1. Sign in / Session| SupaAuth
    UI -->|2. RLS Queries (anon / authenticated)| DB_Public
    UI -->|3. Trigger OAuth / Sends| Func_Social
    FB_SDK -->|Embedded Signup Code| Func_Social

    %% Backend Interactions
    Func_OAuth -->|Atomic token exchange & account save| DB_Secret
    Func_OAuth -->|Create connected account doc| DB_Public
    Func_Social -->|Acquire send lock / Check 24h window| DB_Secret
    Func_Social -->|Post message / comment| GraphAPI
    Func_Social -->|Post WhatsApp message| WABA
    Func_Social -->|Ingest outbound message| DB_Public

    %% Inbound Webhook Interactions
    MetaWebhook -->|Signed Raw Event| Func_Webhook
    Func_Webhook -->|Verify HMAC & Log Idempotency| DB_Secret
    Func_Webhook -->|Download Inbound Media| Storage
    Func_Webhook -->|Atomic Ingest (ingest_message)| DB_Public
```

### 1.2 Separation of Concerns
1. **User Identity vs Channel Authorization**:
   - **User Application Login**: Handled by Supabase Auth (`auth.users`) via Email/Password or direct "Continue with Facebook" OAuth (`provider: 'facebook'`, `email, public_profile`). This verifies the human operator's identity.
   - **Business Channel Authorization**: Decoupled from user login. Handled via dedicated Meta OAuth 2.0 flows with Business and Page scopes (`pages_manage_posts`, `pages_manage_messages`, `whatsapp_business_messaging`). Stored exclusively in server-isolated `provider_credentials`.
2. **Client Privilege Boundary**:
   - The browser client only holds an `authenticated` JWT signed by Supabase Auth.
   - The client has zero direct write access to conversations, zero access to provider credentials, and cannot invoke Meta APIs directly.
   - All mutations pass through security-definer RPCs (`public.app_action`) or authenticated Edge Functions.

---

## 2. Direct Login Sequence Flows

### 2.1 Facebook Page & Messenger OAuth Flow
```mermaid
sequenceDiagram
    autonumber
    actor Admin as Workspace Admin
    participant UI as React SPA
    participant Edge as Edge Function (social / oauth-callback)
    participant DB as PostgreSQL (Supabase)
    participant Meta as Meta Graph API (v27.0)

    Admin->>UI: Click "Connect with Facebook"
    UI->>Edge: POST /social { action: "startOAuth", platform: "facebook" }
    Edge->>DB: Insert cryptographically random state into oauth_states (expires in 10m)
    Edge-->>UI: Return Meta OAuth Dialog URL
    UI->>Meta: Redirect to Meta OAuth (dialog/oauth) with Page scopes
    Admin->>Meta: Approves Facebook Pages & permissions
    Meta-->>Edge: Redirect GET /oauth-callback?code=CODE&state=STATE
    Edge->>DB: Atomically DELETE FROM oauth_states WHERE id=hash(STATE)
    alt State invalid or expired
        Edge-->>UI: Redirect to /accounts?error=InvalidState
    else State valid
        Edge->>Meta: Exchange code for short-lived user token
        Edge->>Meta: Exchange short-lived token for 60-day Long-Lived Token (fb_exchange_token)
        Edge->>Meta: GET /me/accounts?fields=id,name,access_token
        Meta-->>Edge: List of managed Facebook Pages & Page Tokens
        Edge->>Meta: POST /{page_id}/subscribed_apps (messages, feed)
        Edge->>DB: Upsert into provider_credentials (workspace_id, account_id, page_token)
        Edge->>DB: Upsert into records (accounts collection, status='connected')
        Edge-->>UI: Redirect to /accounts?connected=1
        UI->>Admin: Displays connected Facebook Page badge
    end
```

### 2.2 Instagram Professional Account Discovery Flow
```mermaid
sequenceDiagram
    autonumber
    actor Admin as Workspace Admin
    participant UI as React SPA
    participant Edge as Edge Function (oauth-callback)
    participant DB as PostgreSQL (Supabase)
    participant Meta as Meta Graph API

    Admin->>UI: Click "Connect with Instagram"
    UI->>Edge: Start OAuth with scopes: instagram_basic, instagram_manage_comments, instagram_manage_messages
    Edge-->>UI: Meta OAuth URL
    UI->>Meta: Redirect & User approves Instagram access
    Meta-->>Edge: Return authorization code & state
    Edge->>Meta: Exchange code for long-lived token
    Edge->>Meta: Query /me/accounts?fields=id,name,access_token,instagram_business_account{id,username}
    alt Linked Instagram Business Account Found
        Edge->>Meta: POST /{page_id}/subscribed_apps (subscribed_fields='messages,messaging_postbacks,feed')
        Edge->>DB: Store credentials in provider_credentials (platform: 'instagram', external_id: ig_id)
        Edge->>DB: Create account record in public.records
        Edge-->>UI: Redirect to /accounts?connected=1
    else No linked Instagram Business Account
        Edge-->>UI: Return descriptive error: "No Instagram Professional account linked to managed Facebook Pages"
    end
```

### 2.3 WhatsApp Business Cloud API & Embedded Signup
```mermaid
sequenceDiagram
    autonumber
    actor Admin as Workspace Admin
    participant UI as React SPA
    participant FB_SDK as Meta JS SDK (FB.login)
    participant Edge as Edge Function (social)
    participant DB as PostgreSQL (Supabase)
    participant WABA as Meta WhatsApp Cloud API

    Admin->>UI: Click "Connect WhatsApp via Meta"
    UI->>FB_SDK: FB.login with config_id & response_type='code'
    FB_SDK->>Admin: Displays Meta WhatsApp Embedded Signup Modal
    Admin->>FB_SDK: Selects WABA, Phone Number, and Business Info
    FB_SDK-->>UI: Returns authorization code via session callback
    UI->>Edge: POST /social { action: "exchangeWhatsAppCode", code }
    Edge->>WABA: Exchange code for Access Token
    Edge->>WABA: Query /me/businesses & /owned_whatsapp_business_accounts
    Edge->>WABA: Query /{waba_id}/phone_numbers
    Edge->>WABA: POST /{waba_id}/subscribed_apps
    Edge->>DB: Store token & WABA ID in provider_credentials
    Edge->>DB: Insert account in records
    Edge-->>UI: Return account connected status

    Note over Admin,UI: Sandbox Fallback Flow (When Meta Business Verification is Pending)
    Admin->>UI: Open "Meta Sandbox Fallback"
    Admin->>UI: Input Developer Phone Number ID & Sandbox Access Token
    UI->>Edge: POST /social { action: "connectSandboxWhatsApp", phoneNumberId, accessToken }
    Edge->>WABA: GET /{phoneNumberId} (Validate credentials server-side)
    Edge->>DB: Store in provider_credentials (secret: { access_token, sandbox: true })
    Edge-->>UI: WhatsApp Sandbox Connected & ready for live testing
```

---

## 3. PostgreSQL Schema, RLS & Secret Isolation

### 3.1 Entity Relationship Diagram

```mermaid
erDiagram
    workspaces ||--o{ workspace_members : has
    workspaces ||--o{ records : owns
    workspaces ||--o{ provider_credentials : protects
    workspaces ||--o{ oauth_states : tracks
    workspaces ||--o{ send_operations : coordinates
    records ||--o{ records : nests_messages_and_notes

    workspaces {
        uuid id PK
        text name
        uuid owner_id FK
        jsonb details
        timestamptz created_at
    }

    workspace_members {
        uuid workspace_id FK
        uuid user_id FK
        text role
        text name
        text email
    }

    records {
        uuid workspace_id FK
        text collection
        text parent_id
        text id
        jsonb data
    }

    provider_credentials {
        uuid workspace_id FK
        text account_id PK
        text platform
        text external_id
        jsonb secret
    }

    oauth_states {
        text id PK
        uuid workspace_id FK
        uuid user_id FK
        text platform
        text verifier
        timestamptz expires_at
    }

    send_operations {
        uuid workspace_id FK
        uuid id PK
        text conversation_id
        text status
        jsonb result
        timestamptz created_at
    }

    webhook_events {
        uuid id PK
        text provider
        text account_id
        text external_message_id
        text event_type
        jsonb payload
        timestamptz created_at
    }
```

### 3.2 Role-Based Access Control (RBAC) Matrix

| Resource / Action | Admin | Digital Marketing | Support Agent | Read-Only Analyst | Anonymous |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Read Workspace & Members** | ✅ Full | ✅ Full | ✅ Full | ✅ Full | ❌ Blocked |
| **Manage Members & Workspace Details** | ✅ Full | ❌ Blocked | ❌ Blocked | ❌ Blocked | ❌ Blocked |
| **Connect / Disconnect Channels** | ✅ Full | ❌ Blocked | ❌ Blocked | ❌ Blocked | ❌ Blocked |
| **Read Conversations** | ✅ All | ✅ All | ⚠️ Assigned Only | ✅ All | ❌ Blocked |
| **Read Messages & Notes** | ✅ All | ✅ All | ⚠️ Assigned Only | ✅ All | ❌ Blocked |
| **Send Outbound Replies** | ✅ Allowed | ✅ Allowed | ⚠️ Assigned Only | ❌ Blocked | ❌ Blocked |
| **Add Internal Notes** | ✅ Allowed | ✅ Allowed | ⚠️ Assigned Only | ❌ Blocked | ❌ Blocked |
| **Reassign Conversations** | ✅ Allowed | ✅ Allowed | ❌ Blocked | ❌ Blocked | ❌ Blocked |
| **View Audit Logs** | ✅ Full | ❌ Blocked | ❌ Blocked | ❌ Blocked | ❌ Blocked |
| **Read `provider_credentials`** | ❌ Blocked | ❌ Blocked | ❌ Blocked | ❌ Blocked | ❌ Blocked |

### 3.3 Zero-Trust Secret Isolation Design
1. **Revocation of Client Privileges**:
   ```sql
   REVOKE ALL ON public.provider_credentials, public.oauth_states, public.send_operations, public.webhook_events FROM anon, authenticated;
   GRANT ALL ON public.provider_credentials, public.oauth_states, public.send_operations, public.webhook_events TO service_role;
   ```
2. **Isolation Guarantee**:
   Even if an attacker gains compromised Admin credentials or executes arbitrary Supabase client queries, `provider_credentials` cannot be read via PostgREST. Decryption and usage occur exclusively inside ephemeral Supabase Edge Functions with `service_role`.

---

## 4. Webhook Security, Idempotency & Reply Safety

### 4.1 Timing-Safe Raw-Body HMAC SHA-256 Verification
Meta signs every webhook event using `X-Hub-Signature-256 = sha256=<HMAC_HEX>`. To guard against timing attacks and body mutation:
1. The Edge Function reads the unparsed stream (`await req.text()`).
2. Web Crypto API imports `META_APP_SECRET` as an HMAC-SHA256 key.
3. Verification is executed using `crypto.subtle.verify`, providing constant-time byte comparison:
```typescript
export async function verifySignature(raw: string, header: string | null, secret: string): Promise<boolean> {
  if (!header?.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const hex = header.slice(7);
  if (!/^[0-9a-f]{64}$/.test(hex)) return false;
  const signatureBytes = new Uint8Array(hex.match(/../g)!.map(x => parseInt(x, 16)));
  return await crypto.subtle.verify('HMAC', key, signatureBytes, new TextEncoder().encode(raw));
}
```

### 4.2 Webhook Idempotency & Duplicate Suppression
Meta guarantees *at-least-once* delivery and will retry unacknowledged deliveries for up to 24 hours with exponential backoff.
* **Dual Layer Protection**:
  1. **Primary Index Deduplication**: `webhook_events` enforces `UNIQUE(account_id, external_message_id)`.
  2. **Advisory Transaction Locking**: Ingestion RPC `public.ingest_message` executes `pg_advisory_xact_lock(hashtextextended(wid || cid, 0))` ensuring thread-safe serialized processing per conversation. If `messages` already contains the external ID with identical content, the transaction returns `changed = false` without updating unread counts or trigger cascades.

### 4.3 Meta 24-Hour Customer Service Reply Window
Meta's Cloud API strictly prohibits free-form messages outside a 24-hour window from the user's last inbound message:
$$\text{Window Active} \iff \text{now} - \text{lastInboundAt} < 24 \times 3600 \times 1000 \text{ ms}$$
* **Client Guard**: The composer UI disables the send button and alerts the user when the 24-hour window has expired.
* **Edge Function Enforcement**: Before initiating any HTTP POST to Graph API, the Edge Function inspects `c.lastInboundAt`. If expired, it rejects with `400 Bad Request` ("The 24-hour customer service window is closed").

### 4.4 Ambiguous 5xx / Network Timeout Reply Safety
When an outbound send experiences an HTTP timeout or 502/503 from Meta:
1. OmniConnect creates a pre-send claim in `send_operations` with a unique UUID (`operation_id`).
2. Unique index `one_active_send` prevents concurrent sends to the same conversation.
3. If the network call times out, the Edge Function sets `status = 'unknown'` and flags `conversations.uncertainReply = true`.
4. Automatic retries are strictly blocked. The UI prompts the agent to verify on the native platform before sending again, eliminating duplicate customer replies.

---

## 5. Meta App Review & Production Readiness Plan

To transition OmniConnect from Sandbox Mode to Live Production:

### 5.1 Required Permission Scopes
* **Facebook & Messenger**: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `pages_manage_messages`, `pages_read_user_content`.
* **Instagram Professional**: `instagram_basic`, `instagram_manage_comments`, `instagram_manage_messages`.
* **WhatsApp Business Cloud API**: `whatsapp_business_management`, `whatsapp_business_messaging`.

### 5.2 Step-by-Step Onboarding & Review Path
1. **Meta Business Verification**: Submit legal incorporation documents for Creativex Media (Pvt) Ltd, utility bill / bank statement matching the legal address, and phone number verification.
2. **Tech Provider / Solution Partner Registration**: Register Creativex under Meta Business Manager as a Solution Provider to enable multi-tenant Embedded Signup on behalf of third-party clients.
3. **App Review Screencast & Instructions**:
   - Provide test login credentials with pre-configured Facebook Pages and test Instagram accounts.
   - Record step-by-step screencast demonstrating why each requested scope is necessary for social inbox operation.
4. **Mandatory Compliance Endpoints**:
   - **Data Deletion Callback URL**: Provide a valid endpoint responding with `{"url": "https://domain/deletion-status?id=...", "confirmation_code": "..."}` implementing Facebook Data Deletion requests.
   - **Privacy Policy & Terms of Service**: Live, publicly reachable URLs explaining customer data handling, token retention, and GDPR/CCPA compliance.

---

## 6. 3-Month Production Integration Proposal (Firebase Stack)

Creativex's existing production codebase operates on **React 19, TypeScript, Firebase Auth, Cloud Firestore, Cloud Functions v2 (Node.js 22), and Google Cloud Secret Manager**. Below is the roadmap to port the prototype into production.

### 6.1 Architecture Mapping: Supabase Prototype to Firebase Production

| Prototype (Supabase) | Production (Firebase / GCP) | Migration & Hardening Strategy |
| :--- | :--- | :--- |
| **Supabase Auth** | Firebase Auth | Configure Facebook Identity Provider in Firebase Auth Console. Use `signInWithPopup(auth, facebookProvider)` in React 19. |
| **PostgreSQL RLS** | Cloud Firestore Security Rules | Translate SQL RLS policies into hierarchical Firestore rules (`workspaces/{wId}/conversations/{cId}`). |
| **`provider_credentials`** | Cloud Firestore Private Collection + Google Secret Manager | Store refresh tokens in GCP Secret Manager; keep non-secret metadata in server-only Firestore collection (`/workspaces/{wId}/channel_secrets/{cId}`). |
| **Supabase Edge Functions (Deno)** | Cloud Functions v2 (Node.js 22) | Port Deno TypeScript functions to Node 22 ESM Cloud Functions (`onRequest`), leveraging `@google-cloud/secret-manager` and `firebase-admin`. |
| **`message-media` Bucket** | Cloud Storage for Firebase | Private bucket with signed download/upload URLs (15-minute expiry) and automated lifecycle deletion. |

### 6.2 Firestore Security Rules Translation

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isMember(workspaceId) {
      return request.auth != null && 
        exists(/databases/$(database)/documents/workspaces/$(workspaceId)/members/$(request.auth.uid));
    }
    
    function memberRole(workspaceId) {
      return get(/databases/$(database)/documents/workspaces/$(workspaceId)/members/$(request.auth.uid)).data.role;
    }

    match /workspaces/{workspaceId} {
      allow read: if isMember(workspaceId);
      allow write: if memberRole(workspaceId) == 'admin';

      match /conversations/{conversationId} {
        allow read: if isMember(workspaceId) && 
          (memberRole(workspaceId) in ['admin', 'marketing', 'analyst'] || 
           resource.data.assignedTo == request.auth.uid);
        allow update: if isMember(workspaceId) && memberRole(workspaceId) != 'analyst';
        
        match /messages/{messageId} {
          allow read: if isMember(workspaceId);
          allow write: if false; // Messages written exclusively via Cloud Functions v2
        }
      }

      // Channel credentials collection is strictly inaccessible to clients
      match /channel_credentials/{channelId} {
        allow read, write: if false;
      }
    }
  }
}
```

### 6.3 12-Week Delivery Roadmap (3-Month Contract)

```mermaid
gantt
    title OmniConnect 3-Month Production Engineering Roadmap
    dateFormat  YYYY-MM-DD
    section Month 1: Foundation & Auth
    Port Deno to Cloud Functions v2 (Node 22)       :2026-12-01, 14d
    Firestore Schema & Security Rules Hardening     :2026-12-15, 14d
    GCP Secret Manager Token Vault Integration     :2026-12-22, 14d

    section Month 2: Meta APIs & Review
    Facebook & Instagram Direct OAuth Port          :2027-01-05, 14d
    WhatsApp Cloud API & Embedded Signup Integration:2027-01-19, 14d
    Meta App Review Submission & Verification       :2027-01-26, 14d

    section Month 3: Reliability & Scale
    Distributed Webhook Deduplication (Pub/Sub)     :2027-02-09, 10d
    Automated Testing (Firestore Rules, Emulator)   :2027-02-19, 10d
    Production Deployment & SLA Verification        :2027-02-27, 8d
```

* **Weeks 1–4 (Core Migration & Secret Hardening)**:
  - Initialize Firebase Functions v2 codebase with ESM & Node.js 22.
  - Implement Cloud Firestore collections and comprehensive Firestore Security Rules test suite with `@firebase/rules-unit-testing`.
  - Wire GCP Secret Manager for encryption at rest of channel access tokens.
* **Weeks 5–8 (Meta Direct Flows & App Review Submission)**:
  - Implement production Facebook Login for Business and WhatsApp Embedded Signup.
  - Prepare test data, record compliance screencasts, and submit for Meta App Review.
  - Build GDPR Data Deletion Callback handler and live status verification endpoints.
* **Weeks 9–12 (Resilience, Queues & Production Launch)**:
  - Add Google Cloud Pub/Sub queueing between webhook ingestion and message storage to prevent burst throttling during traffic spikes.
  - Implement comprehensive end-to-end integration tests using Firebase Emulator Suite.
  - Deploy to production Firebase Hosting + Cloud Functions and monitor live SLAs.

---
*OmniConnect Architecture Brief & Proposal · Creativex Media (Pvt) Ltd*
