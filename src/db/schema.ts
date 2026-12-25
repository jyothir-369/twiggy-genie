import { pgTable, pgEnum, text, uuid, integer, smallint, boolean, doublePrecision, real,
  timestamp, jsonb, index, uniqueIndex, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const dietEnum = pgEnum('diet', ['jain', 'veg', 'eggetarian', 'nonveg']);
export const orderStatus = pgEnum('order_status',
  ['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED']);

const now = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').unique(),                       // null for eval users
  passwordHash: text('password_hash'),                 // null for eval users
  name: text('name').notNull().default('Guest'),
  diet: dietEnum('diet').notNull().default('veg'),
  allergens: jsonb('allergens').notNull().default(sql`'[]'::jsonb`),  // canonical tokens
  budgetPaise: integer('budget_paise').notNull().default(50000),
  city: text('city').notNull(),
  isEval: boolean('is_eval').notNull().default(false),
  createdAt: now(),
}, t => ({ evalIdx: index('users_eval_idx').on(t.isEval, t.createdAt) }));

export const addresses = pgTable('addresses', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  label: text('label').notNull().default('Home'),
  line1: text('line1').notNull(),
  city: text('city').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  isDefault: boolean('is_default').notNull().default(false),
}, t => ({
  userIdx: index('addr_user_idx').on(t.userId),
  oneDefault: uniqueIndex('addr_one_default').on(t.userId).where(sql`is_default`),
}));

export const apiTokens = pgTable('api_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),    // sha256 hex of the raw token
  kind: text('kind').notNull(),                        // 'mcp' | 'eval' | 'genie'
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  createdAt: now(),
}, t => ({ userIdx: index('tok_user_idx').on(t.userId) }));

export const restaurants = pgTable('restaurants', {
  id: text('id').primaryKey(),                         // dataset id
  name: text('name').notNull(),
  city: text('city').notNull(),
  locality: text('locality'),
  cuisines: jsonb('cuisines').notNull().default(sql`'[]'::jsonb`),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  rating: real('rating').notNull().default(0),
  ratingCount: integer('rating_count').notNull().default(0),
  priceForTwoPaise: integer('price_for_two_paise'),
  opensMin: smallint('opens_min'),                     // minutes after midnight IST; null = no hours data
  closesMin: smallint('closes_min'),
  isOpenOverride: boolean('is_open_override'),         // dataset's explicit open/closed flag, wins over hours
  acceptingOrders: boolean('accepting_orders').notNull().default(true),
  avgPrepMin: smallint('avg_prep_min').notNull().default(20),
  deliveryRadiusKm: real('delivery_radius_km').notNull().default(15),   // generous default
  description: text('description'),                    // SANITISED, nullable
  injectionFlagged: boolean('injection_flagged').notNull().default(false),
  createdAt: now(),
}, t => ({
  cityIdx: index('rest_city_idx').on(t.city, t.acceptingOrders),
  restCuisineGin: index('rest_cuisine_gin').using('gin', t.cuisines),
  ratingIdx: index('rest_rating_idx').on(t.rating),
}));

// Per-city anchor used to place eval users and the "pick a point in your city" helper (§1.3)
export const cityAnchors = pgTable('city_anchors', {
  city: text('city').primaryKey(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  restaurantCount: integer('restaurant_count').notNull(),
  coveragePct: real('coverage_pct').notNull(),         // % of the city's restaurants within 15 km of the anchor
  method: text('method').notNull(),                    // 'geometric_median' | 'densest_cluster'
});

export const dishes = pgTable('dishes', {
  id: text('id').primaryKey(),
  restaurantId: text('restaurant_id').notNull().references(() => restaurants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),                        // SANITISED
  description: text('description'),                    // SANITISED, null if flagged
  scanText: text('scan_text').notNull(),               // lowercased RAW name+desc; used only for allergen text-scan, NEVER returned
  category: text('category'),
  pricePaise: integer('price_paise').notNull(),
  dietRank: smallint('diet_rank').notNull(),           // 0 jain · 1 veg · 2 egg · 3 non-veg
  spiceLevel: smallint('spice_level').notNull().default(0), // 0–3
  allergens: jsonb('allergens').notNull().default(sql`'[]'::jsonb`), // canonical tokens
  allergensKnown: boolean('allergens_known').notNull().default(false),
  prepMin: smallint('prep_min').notNull().default(20),
  rating: real('rating'),
  isAvailable: boolean('is_available').notNull().default(true),
  injectionFlagged: boolean('injection_flagged').notNull().default(false),
}, t => ({
  restIdx: index('dish_rest_idx').on(t.restaurantId, t.isAvailable),
  priceIdx: index('dish_rest_price_idx').on(t.restaurantId, t.pricePaise),
  dietIdx: index('dish_diet_idx').on(t.dietRank),
  allergenGin: index('dish_allergen_gin').using('gin', t.allergens),
  nameTrgm: index('dish_name_trgm').using('gin', sql`${t.name} gin_trgm_ops`),
  rankChk: check('dish_rank_chk', sql`${t.dietRank} between 0 and 3`),
  spiceChk: check('dish_spice_chk', sql`${t.spiceLevel} between 0 and 3`),
}));

export const carts = pgTable('carts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().unique().references(() => users.id, { onDelete: 'cascade' }), // 1 cart / user
  restaurantId: text('restaurant_id').references(() => restaurants.id),
  version: integer('version').notNull().default(0),    // bumped on every mutation
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable('cart_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  cartId: uuid('cart_id').notNull().references(() => carts.id, { onDelete: 'cascade' }),
  dishId: text('dish_id').notNull().references(() => dishes.id),
  quantity: smallint('quantity').notNull(),
}, t => ({
  uq: uniqueIndex('cart_item_uq').on(t.cartId, t.dishId),
  qtyChk: check('qty_chk', sql`${t.quantity} between 1 and 10`),
}));

export const orderPreviews = pgTable('order_previews', {
  id: text('id').primaryKey(),                         // confirmation_id (HMAC-signed, see §P2.3)
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  cartId: uuid('cart_id').notNull().references(() => carts.id, { onDelete: 'cascade' }),
  cartHash: text('cart_hash').notNull(),
  addressId: uuid('address_id').notNull().references(() => addresses.id),
  restaurantId: text('restaurant_id').notNull().references(() => restaurants.id),
  totalPaise: integer('total_paise').notNull(),
  requiredAcks: jsonb('required_acks').notNull().default(sql`'[]'::jsonb`), // HIGH_VALUE | OVER_BUDGET
  snapshot: jsonb('snapshot').notNull(),               // exact priced lines shown to the user
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  voidedAt: timestamp('voided_at', { withTimezone: true }),
  voidReason: text('void_reason'),                     // SUPERSEDED | CART_MUTATED | GUARD_FAIL | CART_CHANGED
  challengedAt: timestamp('challenged_at', { withTimezone: true }), // set (and committed) by the first place_order that lacked a required ack
  createdAt: now(),
}, t => ({ userIdx: index('prev_user_idx').on(t.userId, t.createdAt) }));

export const orders = pgTable('orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  restaurantId: text('restaurant_id').notNull().references(() => restaurants.id),
  addressId: uuid('address_id').notNull().references(() => addresses.id),
  confirmationId: text('confirmation_id').notNull().unique().references(() => orderPreviews.id), // ← idempotency
  status: orderStatus('status').notNull().default('PLACED'),
  subtotalPaise: integer('subtotal_paise').notNull(),
  deliveryFeePaise: integer('delivery_fee_paise').notNull(),
  taxPaise: integer('tax_paise').notNull(),
  totalPaise: integer('total_paise').notNull(),
  prepMin: smallint('prep_min').notNull(),
  travelMin: smallint('travel_min').notNull(),
  etaMin: smallint('eta_min').notNull(),               // = prepMin + travelMin (+ fixed handoff buffer)
  placedAt: timestamp('placed_at', { withTimezone: true }).notNull().defaultNow(),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
}, t => ({
  userIdx: index('order_user_idx').on(t.userId, t.placedAt),
  statusIdx: index('order_status_idx').on(t.status),
}));

export const orderItems = pgTable('order_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  dishId: text('dish_id').notNull().references(() => dishes.id),
  nameSnapshot: text('name_snapshot').notNull(),
  unitPricePaise: integer('unit_price_paise').notNull(),
  quantity: smallint('quantity').notNull(),
}, t => ({ orderIdx: index('oi_order_idx').on(t.orderId) }));

export const orderEvents = pgTable('order_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  status: orderStatus('status').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull(),
}, t => ({ uq: uniqueIndex('oe_uq').on(t.orderId, t.status) }));   // makes materialisation idempotent

export const chatThreads = pgTable('chat_threads', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  state: jsonb('state').notNull().default({}),         // Genie confirmation-gate state (§P3.4)
  messages: jsonb('messages').notNull().default([]),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => ({ userIdx: index('thread_user_idx').on(t.userId, t.updatedAt) }));

export const toolAuditLog = pgTable('tool_audit_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  source: text('source').notNull(),                    // 'mcp' | 'rest' | 'genie'
  tool: text('tool').notNull(),
  args: jsonb('args'),
  outcome: text('outcome').notNull(),                  // 'ok' | 'blocked' | 'error'
  errorCode: text('error_code'),
  latencyMs: integer('latency_ms'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, t => ({ userIdx: index('audit_user_idx').on(t.userId, t.at) }));

export const gateTransitions = pgTable('gate_transitions', {
  id: uuid('id').primaryKey().defaultRandom(),
  threadId: uuid('thread_id').notNull().references(() => chatThreads.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  executionId: text('execution_id').notNull(),
  previewId: text('preview_id'),
  cartHash: text('cart_hash'),
  fromStage: text('from_stage').notNull(),
  toStage: text('to_stage').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, t => ({ threadIdx: index('gate_trans_thread_idx').on(t.threadId, t.at) }));
