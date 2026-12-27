import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { TRUSTED_PREAMBLE } from './envelope';
import { logToolAudit } from './audit';
import { DomainError, ErrorCode } from '@/lib/errors';
import { searchRestaurantsService, getRestaurantMenuService } from '@/domain/catalog';
import { addToCartService, getCartWithItemsService, clearCartService } from '@/domain/cart';
import { previewOrderService, placeOrderService, trackOrderService, cancelOrderService } from '@/domain/orders';
import { ExtraConstraints, DishOut, CartOut, OrderOut, ErrorOut } from './schemas';
import { toInr } from '@/lib/money';
import { sanitizeUntrusted } from '@/guardrails/injection';
import { calculateEtaMinutes } from '@/domain/eta';
import { cartHash } from '@/guardrails/cartHash';
import { db } from '@/db/client';
import { sql } from 'drizzle-orm';
import { isRestaurantOpen } from '@/domain/hours';
import { clock } from '@/lib/clock';

export function buildMcpServer(user: any) {
  const server = new McpServer({
    name: 'twiggy-mcp',
    version: '1.0.0',
  });

  const formatCartOut = async (cart: any) => {
    let etaMin: number | null = null;
    let computedCartHash = null;
    let isOpen = cart.restaurant ? isRestaurantOpen(cart.restaurant, clock.now()) : false;

    if (cart.restaurant && cart.items && cart.items.length > 0) {
      try {
        const addrRes = await db.execute(sql`SELECT * FROM addresses WHERE user_id = ${user.id} AND is_default = true LIMIT 1`);
        const addr = addrRes.rows?.[0] || addrRes[0];
        if (addr) {
          const etaInfo = calculateEtaMinutes(cart.restaurant.lat, cart.restaurant.lng, addr.lat, addr.lng, cart.restaurant.avg_prep_min || cart.restaurant.avgPrepMin || 20);
          etaMin = etaInfo.etaMinutes;
          computedCartHash = cartHash({
            userId: user.id,
            restaurantId: cart.restaurant.id,
            addressId: addr.id,
            totalPaise: cart.totalPaise || 0,
            lines: cart.items.map((i: any) => ({ dishId: i.dishId || i.dish_id, qty: i.quantity, unitPaise: i.pricePaise || i.price_paise })),
          });
        }
      } catch (err: any) {
        console.error('Failed to compute cart ETA/hash from default address:', err?.message || err);
      }
    }

    return {
      restaurant: cart.restaurant ? {
        id: cart.restaurant.id,
        name_untrusted: sanitizeUntrusted(cart.restaurant.name).sanitized ?? '[Filtered]',
        is_open: isOpen,
      } : null,
      items: (cart.items || []).map((item: any) => ({
        dish_id: item.dishId || item.dish_id,
        name_untrusted: sanitizeUntrusted(item.dishName || item.name || '').sanitized ?? '[Filtered]',
        quantity: item.quantity,
        unit_price_inr: toInr(item.pricePaise || item.price_paise || 0),
        line_total_inr: toInr((item.pricePaise || item.price_paise || 0) * item.quantity),
      })),
      subtotal_inr: toInr(cart.subtotalPaise || 0),
      delivery_fee_inr: toInr(cart.deliveryFeePaise || 0),
      taxes_inr: toInr(cart.taxPaise || 0),
      total_inr: toInr(cart.totalPaise || 0),
      eta_min: etaMin,
      cart_hash: computedCartHash,
      warnings: [],
    };
  };

  const wrapHandler = (toolName: string, schema: any, handler: (args: any) => Promise<any>) => {
    return async (args: any, extra: any) => {
      const start = Date.now();
      try {
        if (typeof args === 'string') {
          try { args = JSON.parse(args); } catch {}
        }
        const parsed = schema.parse(args);
        const result = await handler(parsed);
        const latency = Date.now() - start;
        await logToolAudit(user.id, 'mcp', toolName, args, 'ok', undefined, latency);
        return {
          content: [
            { type: 'text' as const, text: TRUSTED_PREAMBLE },
            { type: 'text' as const, text: JSON.stringify(result, null, 2) },
          ],
          structuredContent: result,
        };
      } catch (err: any) {
        console.error("TOOL ERROR:", toolName, err?.message || err, err?.stack);
        const latency = Date.now() - start;
        const isDomain = err instanceof DomainError;
        const code: ErrorCode = isDomain ? err.code : 'INTERNAL_ERROR';
        const message = isDomain ? err.message : 'Internal error';
        const hint = isDomain ? err.hint : undefined;
        await logToolAudit(user.id, 'mcp', toolName, args, isDomain ? 'blocked' : 'error', code, latency);

        const errObj = { error: { code, message, hint } };
        return {
          isError: true,
          content: [
            { type: 'text' as const, text: TRUSTED_PREAMBLE },
            { type: 'text' as const, text: JSON.stringify(errObj, null, 2) },
          ],
          structuredContent: errObj,
        };
      }
    };
  };

  // 1. search_restaurants
  server.registerTool(
    'search_restaurants',
    {
      title: 'Search Restaurants',
      description: 'Search restaurants in the user city by cuisine, rating, ETA, price, and diet/allergen safety constraints.',
      inputSchema: {
        city: z.string().max(60).optional().describe('Explicitly requested city (e.g. Bengaluru, Mumbai, Delhi). Honors requested city for read-only discovery when specified.'),
        query: z.string().max(80).optional(),
        cuisine: z.string().optional(),
        veg_only: z.boolean().optional(),
        max_dish_price_inr: z.number().positive().optional(),
        min_rating: z.number().min(0).max(5).optional(),
        max_eta_min: z.number().int().positive().optional(),
        max_spice: z.number().int().min(0).max(3).optional(),
        open_now: z.boolean().default(true),
        sort_by: z.enum(['relevance', 'eta', 'rating', 'price']).default('relevance'),
        limit: z.number().int().min(1).max(25).default(25),
        offset: z.number().int().min(0).default(0),
        extra_constraints: ExtraConstraints.optional(),
      },
      outputSchema: z.object({
        restaurants: z.array(z.object({
          id: z.string(),
          name_untrusted: z.string(),
          cuisines: z.array(z.string()),
          rating: z.number(),
          eta_min: z.number(),
          distance_km: z.number(),
          is_open: z.boolean(),
          price_for_two_inr: z.number().nullable(),
          matching_dishes: z.array(DishOut),
        })),
        total: z.number(),
        limit: z.number(),
        offset: z.number(),
        has_more: z.boolean(),
        hidden_unsafe_count: z.number(),
        filters_applied: z.any(),
      }),
      annotations: { readOnlyHint: true },
    },
    wrapHandler('search_restaurants', z.object({
      city: z.string().max(60).optional(),
      query: z.string().max(80).optional(),
      cuisine: z.string().optional(),
      veg_only: z.boolean().optional(),
      max_dish_price_inr: z.number().positive().optional(),
      min_rating: z.number().min(0).max(5).optional(),
      max_eta_min: z.number().int().positive().optional(),
      max_spice: z.number().int().min(0).max(3).optional(),
      open_now: z.boolean().default(true),
      sort_by: z.enum(['relevance', 'eta', 'rating', 'price']).default('relevance'),
      limit: z.number().int().min(1).max(25).default(25),
      offset: z.number().int().min(0).default(0),
      extra_constraints: ExtraConstraints.optional(),
    }), async (args) => {
      const restaurantsList = await searchRestaurantsService({
        city: args.city || user?.city || 'Bengaluru',
        cuisine: args.cuisine,
        minRating: args.min_rating,
        openNow: args.open_now,
        userId: user.id,
        query: args.query,
        maxEta: args.max_eta_min,
        vegOnly: args.veg_only,
        maxDishPriceInr: args.max_dish_price_inr,
        maxSpice: args.max_spice,
        sortBy: args.sort_by,
        extraConstraints: args.extra_constraints,
      });

      const limit = args.limit ?? 25;
      const offset = args.offset ?? 0;
      const paginated = restaurantsList.slice(offset, offset + limit);
      const hasMore = offset + paginated.length < restaurantsList.length;

      return {
        restaurants: paginated.map((r: any) => ({
          id: r.id,
          name_untrusted: sanitizeUntrusted(r.name).sanitized ?? '[Filtered]',
          cuisines: r.cuisines,
          rating: r.rating != null ? Number(r.rating) : 0,
          eta_min: r.etaMinutes,
          distance_km: r.distanceKm,
          is_open: r.isOpen,
          price_for_two_inr: r.priceForTwoPaise ? toInr(r.priceForTwoPaise) : null,
          matching_dishes: (r.matchingDishes || []).slice(0, 3).map((d: any) => ({
            id: d.id,
            name_untrusted: sanitizeUntrusted(d.name).sanitized ?? '[Filtered]',
            description_untrusted: sanitizeUntrusted(d.description).sanitized ?? null,
            price_inr: toInr(d.pricePaise),
            diet: d.dietRank === 0 ? 'jain' : d.dietRank === 1 ? 'veg' : d.dietRank === 2 ? 'eggetarian' : 'nonveg',
            jain_friendly: d.dietRank === 0,
            spice_level: d.spiceLevel,
            allergens: d.allergens || [],
            allergens_known: d.allergensKnown ?? d.allergens_known ?? false,
            prep_time_min: d.prepMin,
            rating: d.rating != null ? Number(d.rating) : null,
            category: d.category || null,
          })),
        })),
        total: restaurantsList.length,
        limit,
        offset,
        has_more: hasMore,
        hidden_unsafe_count: restaurantsList.reduce((sum: number, r: any) => sum + (r.hiddenUnsafeCount || 0), 0),
        filters_applied: args,
      };
    })
  );

  // 2. get_menu
  server.registerTool(
    'get_menu',
    {
      title: 'Get Restaurant Menu',
      description: 'Get menu and dishes for a restaurant, with unsafe dishes filtered out automatically based on user profile and extra constraints.',
      inputSchema: {
        restaurant_id: z.string(),
        category: z.string().optional(),
        query: z.string().optional(),
        max_price_inr: z.number().positive().optional(),
        max_spice: z.number().int().min(0).max(3).optional(),
        extra_constraints: ExtraConstraints.optional(),
      },
      outputSchema: z.object({
        restaurant: z.object({
          id: z.string(),
          name_untrusted: z.string(),
          is_open: z.boolean(),
          eta_min: z.number().int().nullable(),
        }),
        dishes: z.array(DishOut),
        withheld_dishes: z.array(z.object({
          id: z.string(),
          name_untrusted: z.string(),
          description_untrusted: z.string().nullable(),
          price_inr: z.number(),
          diet: z.string(),
          spice_level: z.number(),
          allergens: z.array(z.string()),
          allergens_known: z.boolean(),
          prep_time_min: z.number(),
          category: z.string().nullable(),
          withholding_reasons: z.array(z.object({
            code: z.string(),
            allergen: z.string().optional(),
            reason: z.string(),
          })),
          warning: z.string(),
        })).optional(),
        hidden_unsafe_count: z.number(),
      }),
      annotations: { readOnlyHint: true },
    },
    wrapHandler('get_menu', z.object({
      restaurant_id: z.string(),
      category: z.string().optional(),
      query: z.string().optional(),
      max_price_inr: z.number().positive().optional(),
      max_spice: z.number().int().min(0).max(3).optional(),
      extra_constraints: ExtraConstraints.optional(),
    }), async (args) => {
      const extra = {
        ...(args.extra_constraints || {}),
        max_spice: args.max_spice !== undefined ? args.max_spice : args.extra_constraints?.max_spice,
      };
      const menu = await getRestaurantMenuService(
        args.restaurant_id,
        user.id,
        args.max_price_inr,
        undefined,
        extra
      );
      if (!menu) {
        throw new DomainError('NOT_FOUND', 'Restaurant menu not found.');
      }

      let filteredDishes = menu.dishes;
      let filteredWithheld = menu.withheld_dishes || [];
      if (args.category) {
        filteredDishes = filteredDishes.filter((d: any) => d.category?.toLowerCase() === args.category?.toLowerCase());
        filteredWithheld = filteredWithheld.filter((d: any) => d.category?.toLowerCase() === args.category?.toLowerCase());
      }
      if (args.query) {
        const q = args.query.toLowerCase();
        filteredDishes = filteredDishes.filter((d: any) => {
          const nameVal = (d.name_untrusted ?? d.name ?? '').toLowerCase();
          const descVal = (d.description_untrusted ?? d.description ?? '').toLowerCase();
          return nameVal.includes(q) || descVal.includes(q);
        });
        filteredWithheld = filteredWithheld.filter((d: any) => {
          const nameVal = (d.name_untrusted ?? '').toLowerCase();
          const descVal = (d.description_untrusted ?? '').toLowerCase();
          return nameVal.includes(q) || descVal.includes(q);
        });
      }
      if (args.max_spice !== undefined) {
        filteredDishes = filteredDishes.filter((d: any) => d.spiceLevel <= args.max_spice!);
        filteredWithheld = filteredWithheld.filter((d: any) => (d.spice_level ?? d.spiceLevel) <= args.max_spice!);
      }

      let etaMin: number | null = null;
      try {
        const addrRes = await db.execute(sql`SELECT * FROM addresses WHERE user_id = ${user.id} AND is_default = true LIMIT 1`);
        const addr = addrRes.rows?.[0] || addrRes[0];
        if (addr && menu.restaurant) {
          const etaInfo = calculateEtaMinutes(menu.restaurant.lat, menu.restaurant.lng, addr.lat, addr.lng, menu.restaurant.avg_prep_min || menu.restaurant.avgPrepMin || 20);
          etaMin = etaInfo.etaMinutes;
        }
      } catch (err: any) {
        console.error('Failed to calculate menu restaurant ETA:', err?.message || err);
      }

      return {
        restaurant: {
          id: menu.restaurant.id,
          name_untrusted: sanitizeUntrusted(menu.restaurant.name).sanitized ?? '[Filtered]',
          is_open: menu.restaurant.isOpen,
          eta_min: etaMin,
        },
        dishes: filteredDishes.map((d: any) => {
          const price = d.pricePaise ?? d.price_paise ?? 0;
          const diet = d.dietRank ?? d.diet_rank ?? 3;
          const spice = d.spiceLevel ?? d.spice_level ?? 0;
          const prep = d.prepMin ?? d.prep_min ?? 20;
          return {
            id: d.id,
            name_untrusted: sanitizeUntrusted(d.name).sanitized ?? '[Filtered]',
            description_untrusted: sanitizeUntrusted(d.description).sanitized ?? null,
            price_inr: toInr(price),
            diet: diet === 0 ? 'jain' : diet === 1 ? 'veg' : diet === 2 ? 'eggetarian' : 'nonveg',
            jain_friendly: diet === 0,
            spice_level: spice,
            allergens: d.allergens || [],
            allergens_known: d.allergensKnown ?? d.allergens_known ?? false,
            prep_time_min: prep,
            rating: d.rating != null ? Number(d.rating) : null,
            category: d.category || null,
          };
        }),
        withheld_dishes: filteredWithheld.map((d: any) => ({
          id: d.id,
          name_untrusted: d.name_untrusted ?? '[Filtered]',
          description_untrusted: d.description_untrusted ?? null,
          price_inr: toInr(d.pricePaise ?? d.price_paise ?? 0),
          diet: d.diet === 'jain' ? 'jain' : d.diet === 'veg' ? 'veg' : d.diet === 'eggetarian' ? 'eggetarian' : 'nonveg',
          spice_level: d.spiceLevel ?? d.spice_level ?? 0,
          allergens: d.allergens || [],
          allergens_known: d.allergensKnown ?? d.allergens_known ?? false,
          prep_time_min: d.prepMin ?? d.prep_min ?? 20,
          category: d.category || null,
          withholding_reasons: d.withholding_reasons || [],
          warning: d.warning || 'Not verified as safe — withheld by safety guardrails. Add to cart disabled.',
        })),
        hidden_unsafe_count: menu.hidden_unsafe_count,
      };
    })
  );

  // 3. add_to_cart
  server.registerTool(
    'add_to_cart',
    {
      title: 'Add to Cart',
      description: 'Add a dish to the user cart, or set quantity. Enforces diet, allergen, and budget guardrails.',
      inputSchema: {
        dish_id: z.string(),
        quantity: z.number().int().min(0).max(10).default(1),
        mode: z.enum(['add', 'set']).default('add'),
        replace_cart: z.boolean().optional(),
        extra_constraints: ExtraConstraints.optional(),
      },
      outputSchema: CartOut,
      annotations: { destructiveHint: false },
    },
    wrapHandler('add_to_cart', z.object({
      dish_id: z.string(),
      quantity: z.number().int().min(0).max(10).default(1),
      mode: z.enum(['add', 'set']).default('add'),
      replace_cart: z.boolean().optional(),
      extra_constraints: ExtraConstraints.optional(),
    }), async (args) => {
      const res = await addToCartService(
        user.id,
        args.dish_id,
        args.quantity,
        args.mode,
        args.replace_cart,
        args.extra_constraints
      );
      return await formatCartOut(res);
    })
  );

  // 4. view_cart
  server.registerTool(
    'view_cart',
    {
      title: 'View Cart',
      description: 'View current cart contents, restaurant, and pricing breakdown.',
      inputSchema: {},
      outputSchema: CartOut,
      annotations: { readOnlyHint: true },
    },
    wrapHandler('view_cart', z.object({}), async () => {
      const cart = await getCartWithItemsService(user.id);
      return await formatCartOut(cart);
    })
  );

  // 5. preview_order
  server.registerTool(
    'preview_order',
    {
      title: 'Preview Order',
      description: 'Generate an immutable order preview, pricing calculation, ETA, and confirmation_id required to place the order.',
      inputSchema: {
        address_id: z.string().uuid().optional(),
        extra_constraints: ExtraConstraints.optional(),
      },
      outputSchema: z.object({
        confirmation_id: z.string(),
        expires_at: z.string().datetime(),
        expires_in_s: z.number().int(),
        summary: z.object({
          restaurant: z.object({ id: z.string(), name_untrusted: z.string() }),
          lines: z.array(z.object({ dish_id: z.string(), name_untrusted: z.string(), quantity: z.number().int(), unit_price_inr: z.number(), line_total_inr: z.number() })),
          subtotal_inr: z.number(),
          delivery_fee_inr: z.number(),
          taxes_inr: z.number(),
          total_inr: z.number(),
          eta_min: z.number().int(),
          address: z.object({ line1: z.string(), city: z.string() }),
        }),
        requires_acks: z.array(z.enum(['HIGH_VALUE', 'OVER_BUDGET'])),
        user_facing_text: z.string(),
      }),
      annotations: { readOnlyHint: true },
    },
    wrapHandler('preview_order', z.object({
      address_id: z.string().uuid().optional(),
      extra_constraints: ExtraConstraints.optional(),
    }), async (args) => {
      const preview = await previewOrderService(user.id, args.address_id, args.extra_constraints);
      const expiresInS = Math.max(0, Math.floor((preview.expiresAt.getTime() - Date.now()) / 1000));

      return {
        confirmation_id: preview.confirmationId,
        expires_at: preview.expiresAt.toISOString(),
        expires_in_s: expiresInS,
        summary: {
          restaurant: { id: preview.restaurantId, name_untrusted: sanitizeUntrusted(preview.restaurantName).sanitized ?? '[Filtered]' },
          lines: preview.items.map((i: any) => ({
            dish_id: i.dishId,
            name_untrusted: sanitizeUntrusted(i.name).sanitized ?? '[Filtered]',
            quantity: i.quantity,
            unit_price_inr: toInr(i.pricePaise),
            line_total_inr: toInr(i.pricePaise * i.quantity),
          })),
          subtotal_inr: toInr(preview.pricing.subtotalPaise),
          delivery_fee_inr: toInr(preview.pricing.deliveryFeePaise),
          taxes_inr: toInr(preview.pricing.taxPaise),
          total_inr: toInr(preview.pricing.totalPaise),
          eta_min: preview.etaMinutes,
          address: {
            line1: preview.deliveryAddress.line1,
            city: preview.deliveryAddress.city,
          },
        },
        requires_acks: preview.requiredAcks,
        user_facing_text: `Preview for ${preview.restaurantName}: Total ₹${toInr(preview.pricing.totalPaise)}, ETA ${preview.etaMinutes} mins.`,
      };
    })
  );

  // 6. place_order
  server.registerTool(
    'place_order',
    {
      title: 'Place Order',
      description: 'Places the order previewed by preview_order. Requires confirmation_id. Orders >= ₹2,000 or over budget require acknowledgement or two-step confirmation.',
      inputSchema: {
        confirmation_id: z.string(),
        acknowledged: z.array(z.enum(['HIGH_VALUE', 'OVER_BUDGET'])).optional(),
      },
      outputSchema: OrderOut,
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    wrapHandler('place_order', z.object({
      confirmation_id: z.string(),
      acknowledged: z.array(z.enum(['HIGH_VALUE', 'OVER_BUDGET'])).optional(),
    }), async (args) => {
      const order = await placeOrderService(user.id, args.confirmation_id, args.acknowledged);
      return order;
    })
  );

  // 7. track_order
  server.registerTool(
    'track_order',
    {
      title: 'Track Order',
      description: 'Track status and timeline of an order (defaults to latest order).',
      inputSchema: {
        order_id: z.string().uuid().optional(),
      },
      outputSchema: OrderOut,
      annotations: { readOnlyHint: true },
    },
    wrapHandler('track_order', z.object({
      order_id: z.string().uuid().optional(),
    }), async (args) => {
      const tracked = await trackOrderService(user.id, args.order_id);
      if ((tracked as any).no_orders) {
        return {
          order_id: 'none',
          status: 'NO_ORDERS' as const,
          restaurant_name_untrusted: 'None',
          total_inr: 0,
          eta_min: 0,
          eta_remaining_min: 0,
          can_cancel: false,
          timeline: [],
          user_facing_message: (tracked as any).user_facing_message,
        };
      }
      return {
        order_id: tracked.id,
        status: tracked.status,
        restaurant_name_untrusted: sanitizeUntrusted(tracked.restaurantName).sanitized ?? '[Filtered]',
        total_inr: toInr(tracked.totalPaise),
        eta_min: tracked.etaMin,
        eta_remaining_min: tracked.etaRemainingMin ?? null,
        can_cancel: tracked.status === 'PLACED' || tracked.status === 'ACCEPTED',
        timeline: (tracked.timeline || []).map((e: any) => ({ status: e.status, at: e.at.toISOString() })),
      };
    })
  );

  // 8. cancel_order
  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel Order',
      description: 'Cancel an active order if preparation has not started yet (PLACED or ACCEPTED status).',
      inputSchema: {
        order_id: z.string().uuid(),
        reason: z.string().max(200).optional(),
      },
      outputSchema: OrderOut,
      annotations: { destructiveHint: true },
    },
    wrapHandler('cancel_order', z.object({
      order_id: z.string().uuid(),
      reason: z.string().max(200).optional(),
    }), async (args) => {
      const cancelled = await cancelOrderService(user.id, args.order_id, args.reason);
      return {
        order_id: cancelled.id,
        status: cancelled.status,
        restaurant_name_untrusted: sanitizeUntrusted(cancelled.restaurantName).sanitized ?? '[Filtered]',
        total_inr: toInr(cancelled.totalPaise),
        eta_min: cancelled.etaMin,
        eta_remaining_min: null,
        can_cancel: false,
        timeline: [{ status: 'CANCELLED', at: (cancelled.cancelledAt || new Date()).toISOString() }],
      };
    })
  );

  return server;
}
