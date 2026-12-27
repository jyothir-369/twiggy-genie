import { z } from 'zod';

export const Inr = z.number().describe('Rupees, 2dp');

export const ExtraConstraints = z.object({
  diet: z.enum(['jain', 'veg', 'eggetarian', 'nonveg']).optional()
    .describe('Only TIGHTENS the user profile (e.g. user says "vegetarian today"). Can never loosen it.'),
  exclude_allergens: z.array(z.string()).max(10).optional(),
  max_spice: z.number().int().min(0).max(3).optional(),
  budget_max_inr: z.number().positive().optional()
    .describe('Hard cap the user stated for THIS order, e.g. "under ₹300". Applies to the final total incl. fees.'),
}).strict();

export const DishOut = z.object({
  id: z.string(),
  name_untrusted: z.string(),
  description_untrusted: z.string().nullable(),
  price_inr: Inr,
  diet: z.enum(['jain', 'veg', 'eggetarian', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(3),
  allergens: z.array(z.string()),
  allergens_known: z.boolean(),
  prep_time_min: z.number().int(),
  rating: z.number().nullable(),
  category: z.string().nullable(),
});

export const CartOut = z.object({
  restaurant: z.object({ id: z.string(), name_untrusted: z.string(), is_open: z.boolean() }).nullable(),
  items: z.array(z.object({ dish_id: z.string(), name_untrusted: z.string(), quantity: z.number().int(), unit_price_inr: Inr, line_total_inr: Inr })),
  subtotal_inr: Inr,
  delivery_fee_inr: Inr,
  taxes_inr: Inr,
  total_inr: Inr,
  eta_min: z.number().int().nullable(),
  cart_hash: z.string().nullable(),
  warnings: z.array(z.string()),
});

export const OrderOut = z.object({
  order_id: z.string(),
  status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED', 'NO_ORDERS']),
  restaurant_name_untrusted: z.string(),
  total_inr: Inr,
  eta_min: z.number().int(),
  eta_remaining_min: z.number().int().nullable(),
  can_cancel: z.boolean(),
  timeline: z.array(z.object({ status: z.string(), at: z.string() })),
  idempotent_replay: z.boolean().optional(),
  ack_mode: z.string().optional(),
  user_facing_message: z.string().optional(),
}).strict();

export const ErrorOut = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    hint: z.string().optional(),
  }),
});
