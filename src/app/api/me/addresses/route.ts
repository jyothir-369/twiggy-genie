import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { db } from '@/db/client';
import { addresses } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import { z } from 'zod';

const AddressSchema = z.object({
  label: z.string().default('Home'),
  line1: z.string().min(1),
  city: z.string().min(1),
  lat: z.number(),
  lng: z.number(),
  isDefault: z.boolean().default(true),
});

export async function GET(req: Request) {
  try {
    const user = await resolveUserFromRequest(req);
    const userAddresses = await db.select().from(addresses).where(eq(addresses.userId, user.id));
    return NextResponse.json({ addresses: userAddresses });
  } catch (err: any) {
    const status = err.code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code: err.code || 'VALIDATION', message: err.message } }, { status });
  }
}

export async function POST(req: Request) {
  try {
    const user = await resolveUserFromRequest(req);
    const body = await req.json();
    const data = AddressSchema.parse(body);

    if (data.isDefault) {
      await db.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, user.id));
    }

    const [newAddr] = await db
      .insert(addresses)
      .values({
        userId: user.id,
        label: data.label,
        line1: data.line1,
        city: data.city,
        lat: data.lat,
        lng: data.lng,
        isDefault: data.isDefault,
      })
      .returning();

    return NextResponse.json(newAddr);
  } catch (err: any) {
    const status = err.code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code: err.code || 'VALIDATION', message: err.message } }, { status });
  }
}
