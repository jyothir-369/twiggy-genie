import { db } from '@/db/client';
import { users, addresses } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { DomainError } from '@/lib/errors';
import { normalizeAllergens } from '@/guardrails/allergens';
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

  await db.update(users).set(updateData).where(eq(users.id, userId));
  return await getUserProfileService(userId);
}

export async function addUserAddressService(userId: string, address: { label?: string; line1: string; city: string; lat: number; lng: number; isDefault?: boolean }) {
  if (address.isDefault) {
    await db.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, userId));
  }

  const [newAddr] = await db
    .insert(addresses)
    .values({
      userId,
      label: address.label || 'Home',
      line1: address.line1,
      city: address.city,
      lat: address.lat,
      lng: address.lng,
      isDefault: address.isDefault || false,
    })
    .returning();

  return newAddr;
}
