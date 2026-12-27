import { db } from '@/db/client';
import { users, addresses, orderPreviews } from '@/db/schema';
import { eq, and, isNull } from 'drizzle-orm';
import { DomainError } from '@/lib/errors';
import { normalizeAllergens } from '@/guardrails/allergens';
import { resolveCity, getCoordinatesForCity } from './geo';
import { clock } from '@/lib/clock';
import { z } from 'zod';

export async function getUserProfileService(userId: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) throw new DomainError('NOT_FOUND', 'User not found.');

  const userAddresses = await db.select().from(addresses).where(eq(addresses.userId, userId));

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    diet: user.diet,
    allergens: user.allergens,
    budgetPaise: user.budgetPaise,
    city: user.city,
    isEval: user.isEval,
    addresses: userAddresses,
  };
}

const UpdateProfileSchema = z.object({
  name: z.string().min(1).optional(),
  diet: z.enum(['jain', 'veg', 'eggetarian', 'nonveg']).optional(),
  allergens: z.array(z.string()).optional(),
  budgetPaise: z.number().positive().optional(),
  city: z.string().min(2).optional(),
});

export async function updateUserProfileService(userId: string, data: any) {
  const parsed = UpdateProfileSchema.parse(data);
  const updateData: any = { ...parsed };
  if (parsed.allergens) {
    updateData.allergens = normalizeAllergens(parsed.allergens);
  }
  if (parsed.city) {
    updateData.city = resolveCity(parsed.city);
  }

  return await db.transaction(async (tx: any) => {
    await tx.update(users).set(updateData).where(eq(users.id, userId));

    const previewAffectingKeys = ['diet', 'allergens', 'budgetPaise', 'city'];
    const affectsPreview = Object.keys(updateData).some(k => previewAffectingKeys.includes(k));

    if (affectsPreview) {
      await tx
        .update(orderPreviews)
        .set({ voidedAt: clock.now(), voidReason: 'PROFILE_CHANGED' })
        .where(and(eq(orderPreviews.userId, userId), isNull(orderPreviews.consumedAt), isNull(orderPreviews.voidedAt)));
    }

    const [user] = await tx.select().from(users).where(eq(users.id, userId));
    const userAddresses = await tx.select().from(addresses).where(eq(addresses.userId, userId));

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      diet: user.diet,
      allergens: user.allergens,
      budgetPaise: user.budgetPaise,
      city: user.city,
      isEval: user.isEval,
      addresses: userAddresses,
    };
  });
}

export async function addUserAddressService(userId: string, address: { label?: string; line1: string; city: string; lat?: number; lng?: number; isDefault?: boolean }) {
  const city = resolveCity(address.city);
  const lat = address.lat;
  const lng = address.lng;

  if (lat === undefined || lng === undefined || typeof lat !== 'number' || typeof lng !== 'number' || isNaN(lat) || isNaN(lng)) {
    throw new DomainError('VALIDATION', 'Precise latitude and longitude coordinates are required for the address. City-centre coordinate fallback is not allowed.');
  }

  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw new DomainError('VALIDATION', 'Invalid latitude or longitude bounds.');
  }

  const validatedLat = lat;
  const validatedLng = lng;

  return await db.transaction(async (tx: any) => {
    if (address.isDefault) {
      await tx.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, userId));
    }

    const [newAddr] = await tx
      .insert(addresses)
      .values({
        userId,
        label: address.label || 'Home',
        line1: address.line1,
        city,
        lat: validatedLat,
        lng: validatedLng,
        isDefault: address.isDefault ?? true,
      })
      .returning();

    return newAddr;
  });
}
