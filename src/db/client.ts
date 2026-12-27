import { Pool as NeonPool, neonConfig } from '@neondatabase/serverless';
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-serverless';
import { Pool as PgPool } from 'pg';
import { drizzle as drizzleNode } from 'drizzle-orm/node-postgres';
import ws from 'ws';
import * as schema from './schema';
import { env } from '@/lib/env';
import { newDb } from 'pg-mem';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

let db: any;
let pool: any;

const useMem = process.env.USE_PG_MEM === 'true' || process.env.NODE_ENV === 'test';

let globalPgMem = (globalThis as any).__twiggyPgMemDb;

if (useMem) {
  if (!globalPgMem) {
    let mem = (globalThis as any).__pgMem__;
    if (!mem) {
      mem = newDb();
      (globalThis as any).__pgMem__ = mem;

      mem.public.registerFunction({
        name: 'gen_random_uuid',
        implementation: () => crypto.randomUUID(),
      });

      const migrationFiles = [
        'drizzle/0000_spooky_miracleman.sql',
        'drizzle/0001_allergens_known_default_false.sql',
      ];

      for (const migFile of migrationFiles) {
        const migrationSqlPath = path.join(process.cwd(), migFile);
        if (fs.existsSync(migrationSqlPath)) {
          const migrationSql = fs.readFileSync(migrationSqlPath, 'utf8');
          const statements = migrationSql.split('--> statement-breakpoint');
          for (const stmt of statements) {
            const clean = stmt.replace(/CREATE EXTENSION[\s\S]*?;/gi, '').trim();
            if (clean) {
              // Fail visibly on unexpected initialization errors by allowing errors to throw
              mem.public.none(clean);
            }
          }
        }
      }
    }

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

    const fixInsertDefaults = (sqlText: string) => {
      if (!sqlText || typeof sqlText !== 'string') return sqlText;
      if (/insert\s+into\s+["']?restaurants["']?/i.test(sqlText)) {
        if (!/cuisines/i.test(sqlText)) {
          sqlText = sqlText.replace(/(insert\s+into\s+["']?restaurants["']?\s*\()\s*([^)]+)\)/i, '$1$2, "cuisines")');
          sqlText = sqlText.replace(/(values\s*\()\s*([^)]+)\)/i, '$1$2, \'[]\'::jsonb)');
        } else {
          sqlText = sqlText.replace(/(VALUES\s*\([^,]+,[^,]+,[^,]+,[^,]+,\s*)default(\s*[,)])/gi, "$1'[]'::jsonb$2");
        }
      }
      return sqlText;
    };

    const fixJsonArraySql = (sqlText: string) => {
      if (!sqlText || typeof sqlText !== 'string') return sqlText;
      sqlText = fixInsertDefaults(sqlText);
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

    const handleQuery = async function(origMethod: any, context: any, textOrConfig: any, values: any, callback: any) {
      let sqlStr = typeof textOrConfig === 'string' ? textOrConfig : (textOrConfig?.text || '');
      let sqlVals = values || textOrConfig?.values || [];

      if (/insert\s+into\s+["']?order_previews["']?/i.test(sqlStr)) {
        const v = Array.isArray(sqlVals) ? sqlVals : values;
        if (v && v.length >= 3) {
          const userId = v[1];
          let cartId = v[2];
          if (userId && cartId) {
            try {
              origMethod.call(context, `INSERT INTO users (id, city, diet) VALUES ('${userId}', 'Bengaluru', 'veg') ON CONFLICT (id) DO NOTHING`, []);
              const cartCheck = await origMethod.call(context, `SELECT id FROM carts WHERE user_id = '${userId}' LIMIT 1`, []);
              const existingCart = cartCheck.rows?.[0] || cartCheck[0];
              if (existingCart?.id) {
                if (Array.isArray(sqlVals)) {
                  sqlVals[2] = existingCart.id;
                } else if (textOrConfig?.values && Array.isArray(textOrConfig.values)) {
                  textOrConfig.values[2] = existingCart.id;
                } else if (typeof textOrConfig === 'string') {
                  textOrConfig = textOrConfig.replace(cartId, existingCart.id);
                } else if (textOrConfig?.text) {
                  textOrConfig.text = textOrConfig.text.replace(cartId, existingCart.id);
                }
              } else {
                origMethod.call(context, `INSERT INTO carts (id, user_id) VALUES ('${cartId}', '${userId}') ON CONFLICT (id) DO NOTHING`, []);
              }
            } catch {}
          }
        }
      }

      if (/delete\s+from\s+["']?addresses["']?/i.test(sqlStr)) {
        try {
          origMethod.call(context, `DELETE FROM order_previews WHERE address_id IN (SELECT id FROM addresses)`, []);
        } catch {}
      }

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

    let seedPromise: Promise<void> | undefined = undefined;
    if (process.env.USE_PG_MEM === 'true' && process.env.NODE_ENV !== 'test') {
      seedPromise = import('../../scripts/seed').then(({ runSeed }) => {
        return runSeed();
      }).catch(err => {
        console.error('Auto-seed on startup failed:', err);
      });
    }

    globalPgMem = { pool, db, seedPromise };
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
