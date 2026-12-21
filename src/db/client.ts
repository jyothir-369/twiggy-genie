import { Pool as NeonPool, neonConfig } from '@neondatabase/serverless';
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-serverless';
import { Pool as PgPool } from 'pg';
import { drizzle as drizzleNode } from 'drizzle-orm/node-postgres';
import ws from 'ws';
import * as schema from './schema';
import { env } from '@/lib/env';

const isLocal = env.DATABASE_URL.includes('localhost') || env.DATABASE_URL.includes('127.0.0.1') || env.DATABASE_URL.includes('postgres://postgres');

let db: any;
let pool: any;

if (isLocal) {
  pool = new PgPool({ connectionString: env.DATABASE_URL });
  db = drizzleNode(pool, { schema });
} else {
  neonConfig.webSocketConstructor = ws;
  pool = new NeonPool({ connectionString: env.DATABASE_URL });
  db = drizzleNeon(pool, { schema });
}

export { db, pool };
