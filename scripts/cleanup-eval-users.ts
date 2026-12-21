import { db } from '../src/db/client';
import { users } from '../src/db/schema';
import { and, eq, lt } from 'drizzle-orm';

async function main() {
  console.log('🧹 Cleaning up eval users older than 48 hours...');
  const cutoff = new Date(Date.now() - 48 * 60 * 60 * 1000);

  const deleted = await db
    .delete(users)
    .where(and(eq(users.isEval, true), lt(users.createdAt, cutoff)))
    .returning({ id: users.id });

  console.log(`✅ Cleaned up ${deleted.length} expired eval users.`);
}

main().catch(err => {
  console.error('❌ Eval cleanup failed:', err);
  process.exit(1);
});
