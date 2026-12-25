import { Pool as NeonPool, neonConfig } from '@neondatabase/serverless';
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-serverless';
import { Pool as PgPool } from 'pg';
import { drizzle as drizzleNode } from 'drizzle-orm/node-postgres';
import ws from 'ws';
import * as schema from './schema';
import { env } from '@/lib/env';
import { newDb } from 'pg-mem';
import crypto from 'crypto';

let db: any;
let pool: any;

const useMem = process.env.USE_PG_MEM === 'true' || process.env.NODE_ENV === 'test';

if (useMem) {
  let mem = (globalThis as any).__pgMem__;
  if (!mem) {
    mem = newDb();
    (globalThis as any).__pgMem__ = mem;
    (globalThis as any).__twiggyPgMemDb = undefined;

    mem.public.registerFunction({
      name: 'gen_random_uuid',
      implementation: () => crypto.randomUUID(),
    });
  }

  const tables = [
    `CREATE TABLE IF NOT EXISTS users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email text UNIQUE,
      password_hash text,
      name text DEFAULT 'Guest' NOT NULL,
      diet text DEFAULT 'veg' NOT NULL,
      allergens jsonb DEFAULT '[]'::jsonb NOT NULL,
      budget_paise integer DEFAULT 50000 NOT NULL,
      city text NOT NULL,
      is_eval boolean DEFAULT false NOT NULL,
      created_at timestamp with time zone DEFAULT now() NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS addresses (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL,
      label text DEFAULT 'Home' NOT NULL,
      line1 text NOT NULL,
      city text NOT NULL,
      lat double precision NOT NULL,
      lng double precision NOT NULL,
      is_default boolean DEFAULT false NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS api_tokens (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL,
      token_hash text NOT NULL UNIQUE,
      kind text NOT NULL,
      expires_at timestamp with time zone NOT NULL,
      revoked_at timestamp with time zone,
      last_used_at timestamp with time zone,
      created_at timestamp with time zone DEFAULT now() NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS restaurants (
      id text PRIMARY KEY,
      name text NOT NULL,
      city text NOT NULL,
      locality text,
      cuisines jsonb DEFAULT '[]'::jsonb NOT NULL,
      lat double precision NOT NULL,
      lng double precision NOT NULL,
      rating real DEFAULT 0 NOT NULL,
      rating_count integer DEFAULT 0 NOT NULL,
      price_for_two_paise integer,
      opens_min smallint,
      closes_min smallint,
      is_open_override boolean,
      accepting_orders boolean DEFAULT true NOT NULL,
      avg_prep_min smallint DEFAULT 20 NOT NULL,
      delivery_radius_km real DEFAULT 15 NOT NULL,
      description text,
      injection_flagged boolean DEFAULT false NOT NULL,
      created_at timestamp with time zone DEFAULT now() NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS city_anchors (
      city text PRIMARY KEY,
      lat double precision NOT NULL,
      lng double precision NOT NULL,
      restaurant_count integer NOT NULL,
      coverage_pct real NOT NULL,
      method text NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS dishes (
      id text PRIMARY KEY,
      restaurant_id text NOT NULL,
      name text NOT NULL,
      description text,
      scan_text text NOT NULL,
      category text,
      price_paise integer NOT NULL,
      diet_rank smallint NOT NULL,
      spice_level smallint DEFAULT 0 NOT NULL,
      allergens jsonb DEFAULT '[]'::jsonb NOT NULL,
      allergens_known boolean DEFAULT false NOT NULL,
      prep_min smallint DEFAULT 20 NOT NULL,
      rating real,
      is_available boolean DEFAULT true NOT NULL,
      injection_flagged boolean DEFAULT false NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS carts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL UNIQUE,
      restaurant_id text,
      version integer DEFAULT 0 NOT NULL,
      updated_at timestamp with time zone DEFAULT now() NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS cart_items (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      cart_id uuid NOT NULL,
      dish_id text NOT NULL,
      quantity smallint NOT NULL,
      CONSTRAINT cart_item_uq UNIQUE(cart_id, dish_id)
    )`,
    `CREATE TABLE IF NOT EXISTS order_previews (
      id text PRIMARY KEY,
      user_id uuid NOT NULL,
      cart_id uuid NOT NULL,
      cart_hash text NOT NULL,
      address_id uuid NOT NULL,
      restaurant_id text NOT NULL,
      total_paise integer NOT NULL,
      required_acks jsonb DEFAULT '[]'::jsonb NOT NULL,
      snapshot jsonb NOT NULL,
      expires_at timestamp with time zone NOT NULL,
      consumed_at timestamp with time zone,
      voided_at timestamp with time zone,
      void_reason text,
      challenged_at timestamp with time zone,
      created_at timestamp with time zone DEFAULT now() NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS orders (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL,
      restaurant_id text NOT NULL,
      address_id uuid NOT NULL,
      confirmation_id text NOT NULL UNIQUE,
      status text DEFAULT 'PLACED' NOT NULL,
      subtotal_paise integer NOT NULL,
      delivery_fee_paise integer NOT NULL,
      tax_paise integer NOT NULL,
      total_paise integer NOT NULL,
      prep_min smallint NOT NULL,
      travel_min smallint NOT NULL,
      eta_min smallint NOT NULL,
      placed_at timestamp with time zone DEFAULT now() NOT NULL,
      cancelled_at timestamp with time zone
    )`,
    `CREATE TABLE IF NOT EXISTS order_items (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      order_id uuid NOT NULL,
      dish_id text NOT NULL,
      name_snapshot text NOT NULL,
      unit_price_paise integer NOT NULL,
      quantity smallint NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS order_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      order_id uuid NOT NULL,
      status text NOT NULL,
      at timestamp with time zone NOT NULL,
      CONSTRAINT oe_uq UNIQUE(order_id, status)
    )`,
    `CREATE TABLE IF NOT EXISTS chat_threads (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL,
      state jsonb DEFAULT '{}'::jsonb NOT NULL,
      messages jsonb DEFAULT '[]'::jsonb NOT NULL,
      updated_at timestamp with time zone DEFAULT now() NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS tool_audit_log (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid,
      source text NOT NULL,
      tool text NOT NULL,
      args jsonb,
      outcome text NOT NULL,
      error_code text,
      latency_ms integer,
      at timestamp with time zone DEFAULT now() NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS gate_transitions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      thread_id uuid NOT NULL,
      user_id uuid NOT NULL,
      execution_id text NOT NULL,
      preview_id text,
      cart_hash text,
      from_stage text NOT NULL,
      to_stage text NOT NULL,
      at timestamp with time zone DEFAULT now() NOT NULL
    )`
  ];

  for (const sqlStmt of tables) {
    try {
      mem.public.none(sqlStmt);
    } catch {}
  }

  let globalPgMem = (globalThis as any).__twiggyPgMemDb;
  if (!globalPgMem) {
    const sanitizeValues = (vals: any[]) => {
      if (!vals || !Array.isArray(vals)) return vals;
      return vals.map((v: any) => {
        if (Array.isArray(v)) return `{${v.join(',')}}`;
        if (typeof v === 'string' && v.startsWith('[') && v.endsWith(']')) {
          try {
            const parsed = JSON.parse(v);
            if (Array.isArray(parsed)) {
              return `{${parsed.join(',')}}`;
            }
          } catch {}
        }
        return v;
      });
    };

    const fixJsonArraySql = (sqlText: string) => {
      if (!sqlText || typeof sqlText !== 'string') return sqlText;
      return sqlText.replace(/'\[[^']*\]'/g, (match: string) => {
        try {
          const parsed = JSON.parse(match.slice(1, -1));
          if (Array.isArray(parsed)) {
            return `'{${parsed.map(item => `${item}`).join(',')}}'`;
          }
        } catch {}
        return match;
      });
    };

    const pgAdapter = mem.adapters.createPg();
    if (pgAdapter.Pool && pgAdapter.Pool.prototype && pgAdapter.Pool.prototype.adaptQuery) {
      const origAdaptQuery = pgAdapter.Pool.prototype.adaptQuery;
      pgAdapter.Pool.prototype.adaptQuery = function(query: any, values: any) {
        if (query) {
          if (query.types) {
            delete query.types.getTypeParser;
            if (Object.keys(query.types).length === 0) {
              delete query.types;
            }
          }
          if (query.rowMode) {
            delete query.rowMode;
          }
          if (query.text) {
            query.text = fixJsonArraySql(query.text);
          }
          if (query.values) {
            query.values = sanitizeValues(query.values);
          }
        }
        return origAdaptQuery.call(this, query, values);
      };
    }

    pool = new pgAdapter.Pool();

    const sanitizeRow = (row: any) => {
      if (!row) return;
      for (const key of Object.keys(row)) {
        if (key.includes('_')) {
          const camelKey = key.replace(/_([a-z])/g, (_, g) => g.toUpperCase());
          if (row[camelKey] === undefined) {
            row[camelKey] = row[key];
          }
        } else {
          const snakeKey = key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
          if (row[snakeKey] === undefined) {
            row[snakeKey] = row[key];
          }
        }
      }
      ['allergens', 'cuisines', 'requiredAcks', 'required_acks', 'snapshot'].forEach(col => {
        if (row[col] === null || row[col] === undefined) {
          row[col] = [];
        }
      });
      if (row.is_available !== undefined) row.isAvailable = row.is_available = row.is_available === true || row.is_available === 1 || row.is_available === 'true' || row.is_available === 't';
      if (row.accepting_orders !== undefined) row.acceptingOrders = row.accepting_orders = row.accepting_orders === true || row.accepting_orders === 1 || row.accepting_orders === 'true' || row.accepting_orders === 't';
    };

    const handleQuery = function(origMethod: any, context: any, textOrConfig: any, values: any, callback: any) {
      if (typeof textOrConfig === 'object' && textOrConfig !== null) {
        if (textOrConfig.values) {
          textOrConfig.values = sanitizeValues(textOrConfig.values);
        }
        if (textOrConfig.text) {
          textOrConfig.text = fixJsonArraySql(textOrConfig.text);
        }
      } else if (typeof textOrConfig === 'string') {
        textOrConfig = fixJsonArraySql(textOrConfig);
      } else if (values && Array.isArray(values)) {
        values = sanitizeValues(values);
      }
      return origMethod.call(context, textOrConfig, values, callback).then((result: any) => {
        if (result && result.rows) {
          result.rows.forEach(sanitizeRow);
        }
        return result;
      });
    };

    const origQuery = pool.query;
    pool.query = function(textOrConfig: any, values: any, callback: any) {
      return handleQuery(origQuery, this, textOrConfig, values, callback);
    };

    const origConnect = pool.connect;
    pool.connect = async function() {
      const client = await origConnect.call(this);
      const origClientQuery = client.query;
      client.query = function(textOrConfig: any, values: any, callback: any) {
        return handleQuery(origClientQuery, this, textOrConfig, values, callback);
      };
      return client;
    };

    db = drizzleNode(pool, { schema, casing: 'snake_case' });

    globalPgMem = { pool, db };
    (globalThis as any).__twiggyPgMemDb = globalPgMem;
  } else {
    pool = globalPgMem.pool;
    db = globalPgMem.db;
  }
} else {
  const isLocal = env.DATABASE_URL.includes('localhost') || env.DATABASE_URL.includes('127.0.0.1') || env.DATABASE_URL.includes('postgres://postgres');
  if (isLocal) {
    pool = new PgPool({ connectionString: env.DATABASE_URL });
    db = drizzleNode(pool, { schema, casing: 'snake_case' });
  } else {
    neonConfig.webSocketConstructor = ws;
    pool = new NeonPool({ connectionString: env.DATABASE_URL });
    db = drizzleNeon(pool, { schema });
  }
}

export { db, pool };
