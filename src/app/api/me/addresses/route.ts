import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { db } from '@/db/client';
import { addresses } from '@/db/schema';
import { eq, and } from 'drizzle-orm';
import { addUserAddressService } from '@/domain/profile';
import { resolveCity } from '@/domain/geo';
import { DomainError } from '@/lib/errors';
import { logToolAudit } from '@/mcp/audit';
import { z } from 'zod';

const AddressSchema = z.object({
  id: z.string().uuid().optional(),
  label: z.string().default('Home'),
  line1: z.string().min(1),
  city: z.string().min(1),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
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
  const start = Date.now();
  let user: any = null;
  let body: any = {};
  try {
    user = await resolveUserFromRequest(req).catch(() => null);
    body = await req.json().catch(() => ({}));
    const data = AddressSchema.parse(body);

    const newAddr = await addUserAddressService(user.id, data);
    const latency = Date.now() - start;
    await logToolAudit(user?.id || null, 'rest', 'addAddress', body, 'ok', undefined, latency);
    return NextResponse.json(newAddr);
  } catch (err: any) {
    const latency = Date.now() - start;
    const code = err.code || 'VALIDATION';
    const status = code === 'UNAUTHENTICATED' ? 401 : 400;
    const outcome = err instanceof DomainError ? 'blocked' : 'error';
    await logToolAudit(user?.id || null, 'rest', 'addAddress', body, outcome, code, latency);
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}

export async function PUT(req: Request) {
  const start = Date.now();
  let user: any = null;
  let body: any = {};
  try {
    user = await resolveUserFromRequest(req).catch(() => null);
    body = await req.json().catch(() => ({}));
    const data = AddressSchema.parse(body);

    if (!data.id) {
      throw new DomainError('VALIDATION', 'Address ID is required for update.');
    }
    const addressId: string = data.id;

    const [existing] = await db.select().from(addresses).where(and(eq(addresses.id, addressId), eq(addresses.userId, user.id)));
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'Address not found or unauthorized.');
    }

    const city = resolveCity(data.city);
    const updated = await db.transaction(async (tx: any) => {
      if (data.isDefault) {
        await tx.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, user.id));
      }
      const [res] = await tx
        .update(addresses)
        .set({
          label: data.label,
          line1: data.line1,
          city,
          lat: data.lat,
          lng: data.lng,
          isDefault: data.isDefault,
        })
        .where(eq(addresses.id, addressId))
        .returning();
      return res;
    });

    const latency = Date.now() - start;
    await logToolAudit(user?.id || null, 'rest', 'updateAddress', body, 'ok', undefined, latency);
    return NextResponse.json(updated);
  } catch (err: any) {
    const latency = Date.now() - start;
    const code = err.code || 'VALIDATION';
    const status = code === 'UNAUTHENTICATED' ? 401 : err.code === 'NOT_FOUND' ? 404 : 400;
    const outcome = err instanceof DomainError ? 'blocked' : 'error';
    await logToolAudit(user?.id || null, 'rest', 'updateAddress', body, outcome, code, latency);
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}

export async function DELETE(req: Request) {
  const start = Date.now();
  let user: any = null;
  let addressId: string | null = null;
  try {
    user = await resolveUserFromRequest(req).catch(() => null);
    const url = new URL(req.url);
    addressId = url.searchParams.get('id');
    if (!addressId) {
      throw new DomainError('VALIDATION', 'Address ID is required.');
    }

    const [existing] = await db.select().from(addresses).where(and(eq(addresses.id, addressId), eq(addresses.userId, user.id)));
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'Address not found or unauthorized.');
    }

    await db.transaction(async (tx: any) => {
      await tx.delete(addresses).where(eq(addresses.id, addressId!));

      if (existing.isDefault) {
        const remaining = await tx.select().from(addresses).where(eq(addresses.userId, user.id)).limit(1);
        if (remaining.length > 0) {
          await tx.update(addresses).set({ isDefault: true }).where(eq(addresses.id, remaining[0].id));
        }
      }
    });

    const latency = Date.now() - start;
    await logToolAudit(user?.id || null, 'rest', 'deleteAddress', { id: addressId }, 'ok', undefined, latency);
    return NextResponse.json({ success: true });
  } catch (err: any) {
    const latency = Date.now() - start;
    const code = err.code || 'VALIDATION';
    const status = code === 'UNAUTHENTICATED' ? 401 : err.code === 'NOT_FOUND' ? 404 : 400;
    const outcome = err instanceof DomainError ? 'blocked' : 'error';
    await logToolAudit(user?.id || null, 'rest', 'deleteAddress', { id: addressId }, outcome, code, latency);
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}
