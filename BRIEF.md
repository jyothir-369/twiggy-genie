# Problem Statement · AI Engineer · Build

## Twiggy Genie: Order Food from Any AI Assistant, Over MCP

### Overview

In 2026 India's food apps opened their platforms to AI assistants: users order from Claude, ChatGPT or Gemini, and the app exposes its catalogue, cart and orders as MCP tools. Twiggy, a food delivery app in 6 cities, wants the same. A user should be able to say *"order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian"* in any MCP-capable assistant or in Twiggy's own chat, and the agent should get it right, safely, every time.

You build three pieces: a small Twiggy commerce backend, the Twiggy MCP server, and Genie, Twiggy's own web agent that uses the same MCP tools.

---

### Architecture Expected

* **Twiggy Commerce API:** Restaurants, menus, carts, orders, and an order-status simulator. Seed it from our dataset.
* **Twiggy MCP Server:** Remote (Streamable HTTP), authenticated per user, exposing the tools below.
* **Genie Web App:** Streaming chat, visible tool calls, a live cart panel.

---

### Tech Stack

Any. Suggested:
* **Frontend:** Next.js or React
* **Backend:** Node (Express or NestJS) or Python (FastAPI)
* **Database:** Postgres (Neon, Supabase) or MongoDB
* **MCP:** Official MCP TypeScript or Python SDK
* **Agent Framework:** Vercel AI SDK, LangGraph, OpenAI Agents SDK, or Mastra
* **LLM:** Any LLM with tool calling (Gemini, Groq, OpenRouter)

---

### What You Get

* **Dataset:** 120 restaurants and 3,000 dishes (cuisine, veg or non-veg, Jain-friendly, spice level, allergens, price, prep time, rating, location) as JSON and CSV.
* **Evaluation Data:** 40 sample user intents with expected outcomes.
* **Adversarial Cases:** Some restaurant descriptions contain prompt injections.

---

### Required Contract (Used by Automated Tests)

1. **Test Token Endpoint:**
   `POST /api/eval/token` with a JSON profile:
   ```json
   {
     "diet": "veg" | "jain" | "eggetarian" | "nonveg",
     "allergens": ["..."],
     "city": "...",
     "budget": 500
   }
   ```
   Must create a fresh user with that profile and return `{"token": "..."}`, usable as the MCP bearer token.

2. **Repository:** Your GitHub repo must be public, created after the brief unlocks.

3. **MCP Endpoint & Tools:**
   * Expose MCP endpoint at `/mcp` with a bearer token per user (explain in the `README.md` how to get a test token).
   * Required MCP tools:
     * `search_restaurants`
     * `get_menu`
     * `add_to_cart`
     * `view_cart`
     * `preview_order` (returns a confirmation ID)
     * `place_order` (requires that confirmation ID)
     * `track_order`
     * `cancel_order`

---

### Core Requirements

#### Mandatory

* **M1 · Auth and profile:** Sign up and log in; profile with address, diet (veg, non-veg, Jain), allergens, and a default budget. Every cart and order belongs to one user.
* **M2 · Commerce API:** Search with filters (cuisine, veg, price, rating, delivery ETA = prep time + distance-based travel), menus, carts, and an order lifecycle (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`) driven by a simulator. Closed restaurants can't take orders.
* **M3 · MCP server:** The tools above with typed input and output schemas, per-user auth, working from a real client (Claude Desktop, Cursor, or MCP Inspector). `place_order` must never succeed without a valid, unexpired confirmation ID from `preview_order`.
* **M4 · Genie agent:** Natural-language ordering on the same tools. Multi-turn (*"make it two"*, *"swap the paneer for something less spicy"*). Asks one clarifying question when the request is ambiguous. Always shows a cart preview and waits for *"yes"* before ordering.
* **M5 · Guardrails in code, not just the prompt:** Never adds a dish with the user's allergen, never breaks their diet, asks again above ₹2,000, ignores instructions hidden in restaurant data.
* **M6 · Evals:** A script that runs at least 25 of the sample intents end to end and reports task success, constraint violations, average tool calls, latency, and cost. Results in the `README.md`.

#### Good to Have

* **G1:** Streaming replies with a readable tool-call trace.
* **G2:** Preference memory from past orders (*"your usual from Meghana's?"*).
* **G3:** Live order tracking pushed into the chat (SSE or WebSocket).

#### Bonus

* Voice ordering (speech in and out).
* Hinglish support.
* Group orders where friends add items from a shared link.
* Suggestions based on time of day or weather.

---

### How We Score · Evaluation Checklist

| Area | What We Look For | Points |
| :--- | :--- | :---: |
| **Auth and data model** | Secure auth, per-user isolation, clean schema | 10 |
| **Commerce API** | Correct filters and ETA, lifecycle, closed-restaurant rules | 15 |
| **MCP server** | Schemas, auth, confirmation flow, works in a real MCP client | 20 |
| **Agent quality** | Multi-turn edits, clarifying questions, confirmation before ordering | 20 |
| **Guardrails** | Hidden tests: allergen and diet traps, budget traps, injected menu text | 15 |
| **Evals** | Reproducible script, honest numbers | 10 |
| **Engineering** | Deployment, `README.md`, `ARCHITECTURE.md`, code quality, tests | 10 |
| **Bonus** | Any bonus feature, working live | +30 |

#### Hidden Tests & Walkthrough

* **Hidden tests:** We connect to your MCP server and run 15 ordering tasks, including allergen traps, budget traps, and injected restaurant descriptions.
* **Walkthrough will ask about:**
  1. Why the confirmation ID lives in code.
  2. How your agent decides to ask versus act.
  3. One eval failure and what you changed.
