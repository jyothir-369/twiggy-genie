# Twiggy Genie — Swiggy-Inspired AI Food Ordering & Commerce Agent

Twiggy Genie is an AI-powered food ordering platform featuring a secure **Commerce API**, a remote **Streamable HTTP MCP server** (`/mcp`), and a streaming web agent (**Genie**). All safety, dietary, allergen, budget, and confirmation rules are strictly enforced **in code**, ensuring that the LLM acts as an untrusted planner.

---

## Architecture & Tech Stack

- **Runtime / Framework:** Next.js 15 App Router + TypeScript (strict) on Vercel
- **Database & ORM:** Neon Postgres + Drizzle ORM
- **MCP:** Official `@modelcontextprotocol/sdk` (Streamable HTTP, stateless mode)
- **Agent:** Vercel AI SDK v5 (`streamText`, `useChat`) + MCP client bridge
- **Security:** Argon2id auth, SHA-256 hashed revocable Bearer tokens, HMAC-signed stateful confirmation IDs, deterministic constraint evaluation, and prompt-injection defense layers.

---

## Quick Start & Setup

### 1. Prerequisites
- Node.js 18+ / 20+ / 22+
- pnpm or npm

### 2. Environment Variables
Copy `.env.example` to `.env` and fill in required secrets:
```env
DATABASE_URL=postgres://...
AUTH_SECRET=32_byte_jwt_signing_secret_here
CONFIRM_HMAC_SECRET=32_byte_confirmation_hmac_secret_here
GOOGLE_GENERATIVE_AI_API_KEY=your_gemini_api_key
EVAL_SECRET=testsecret
```

### 3. Install & Seed Database
```bash
npm install
npm run seed
```

### 4. Run Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) for the Genie UI (`/genie` or `/`).

---

## Testing & Evaluation

### Run Test Suite (Unit, Integration, Property, Agent)
```bash
npx vitest run
```

### Run Benchmark Eval Harness (`intents.json`)
```bash
npm run eval
```

---

## MCP Endpoint Contract (`/mcp`)
Exposes 8 core commerce tools with Zod input/output schemas and bearer authentication (`Authorization: Bearer twg_...`):
1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order`
6. `place_order`
7. `track_order`
8. `cancel_order`
