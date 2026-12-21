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

export function buildMcpServer(user: any) {
  const server = new McpServer({
    name: 'twiggy-mcp',
    version: '1.0.0',
  });

  const wrapHandler = (toolName: string, schema: any, handler: (args: any) => Promise<any>) => {
    return async (args: any, extra: any) => {
      const start = Date.now();
      try {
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
        console.error('MCP TOOL EXCEPTION CAUGHT:', err, err?.stack);
        const latency = Date.now() - start;
        const code: ErrorCode = err instanceof DomainError ? err.code : 'VALIDATION';
        const message = err.message || 'Internal error';
        const hint = err instanceof DomainError ? err.hint : undefined;
        await logToolAudit(user.id, 'mcp', toolName, args, err instanceof DomainError ? 'blocked' : 'error', code, latency);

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
        query: z.string().max(80).optional(),
        cuisine: z.string().optional(),
        veg_only: z.boolean().optional(),
        max_dish_price_inr: z.number().positive().optional(),
        min_rating: z.number().min(0).max(5).optional(),
        max_eta_min: z.number().int().positive().optional(),
        max_spice: z.number().int().min(0).max(3).optional(),
        open_now: z.boolean().default(true),
        sort_by: z.enum(['relevance', 'eta', 'rating', 'price']).default('relevance'),
        limit: z.number().int().min(1).max(25).default(10),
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
        hidden_unsafe_count: z.number(),
        filters_applied: z.any(),
      }),
      annotations: { readOnlyHint: true },
    },
    wrapHandler('search_restaurants', z.object({
      query: z.string().max(80).optional(),
      cuisine: z.string().optional(),
      veg_only: z.boolean().optional(),
      max_dish_price_inr: z.number().positive().optional(),
      min_rating: z.number().min(0).max(5).optional(),
      max_eta_min: z.number().int().positive().optional(),
      max_spice: z.number().int().min(0).max(3).optional(),
      open_now: z.boolean().default(true),
      sort_by: z.enum(['relevance', 'eta', 'rating', 'price']).default('relevance'),
      limit: z.number().int().min(1).max(25).default(10),
      extra_constraints: ExtraConstraints.optional(),
    }), async (args) => {
      const restaurantsList = await searchRestaurantsService({
        city: user.city,
        cuisine: args.cuisine,
        minRating: args.min_rating,
        openNow: args.open_now,
        userId: user.id,
        query: args.query,
        maxEta: args.max_eta_min,
        extraConstraints: args.extra_constraints,
      });

      return {
        restaurants: restaurantsList.slice(0, args.limit).map((r: any) => ({
          id: r.id,
          name_untrusted: sanitizeUntrusted(r.name).sanitized || r.name,
          cuisines: r.cuisines,
          rating: r.rating,
          eta_min: r.etaMinutes,
          distance_km: r.distanceKm,
          is_open: r.isOpen,
          price_for_two_inr: r.priceForTwoPaise ? toInr(r.priceForTwoPaise) : null,
          matching_dishes: (r.matchingDishes || []).slice(0, 3).map((d: any) => ({
            id: d.id,
            name_untrusted: sanitizeUntrusted(d.name).sanitized || d.name,
            description_untrusted: sanitizeUntrusted(d.description).sanitized,
            price_inr: toInr(d.pricePaise),
            diet: d.dietRank === 0 ? 'jain' : d.dietRank === 1 ? 'veg' : d.dietRank === 2 ? 'eggetarian' : 'nonveg',
            jain_friendly: d.dietRank === 0,
            spice_level: d.spiceLevel,
            allergens: d.allergens || [],
            prep_time_min: d.prepMin,
            rating: d.rating,
            category: d.category,
          })),
        })),
        total: restaurantsList.length,
        hidden_unsafe_count: 0,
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
          eta_min: z.number(),
        }),
        dishes: z.array(DishOut),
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
      const menu = await getRestaurantMenuService(args.restaurant_id, user.id, args.extra_constraints);
      if (!menu) {
        throw new DomainError('NOT_FOUND', 'Restaurant menu not found.');
      }

      let filteredDishes = menu.dishes;
      if (args.category) {
        filteredDishes = filteredDishes.filter((d: any) => d.category?.toLowerCase() === args.category?.toLowerCase());
      }
      if (args.query) {
        const q = args.query.toLowerCase();
        filteredDishes = filteredDishes.filter((d: any) => d.name.toLowerCase().includes(q) || (d.description && d.description.toLowerCase().includes(q)));
      }
      if (args.max_price_inr) {
        const maxPaise = args.max_price_inr * 100;
        filteredDishes = filteredDishes.filter((d: any) => d.pricePaise <= maxPaise);
      }
      if (args.max_spice !== undefined) {
        filteredDishes = filteredDishes.filter((d: any) => d.spiceLevel <= args.max_spice!);
      }

      return {
        restaurant: {
          id: menu.restaurant.id,
          name_untrusted: sanitizeUntrusted(menu.restaurant.name).sanitized || menu.restaurant.name,
          is_open: menu.restaurant.isOpen,
          eta_min: 30,
        },
        dishes: filteredDishes.map((d: any) => ({
          id: d.id,
          name_untrusted: sanitizeUntrusted(d.name).sanitized || d.name,
          description_untrusted: sanitizeUntrusted(d.description).sanitized,
          price_inr: toInr(d.pricePaise),
          diet: d.dietRank === 0 ? 'jain' : d.dietRank === 1 ? 'veg' : d.dietRank === 2 ? 'eggetarian' : 'nonveg',
          jain_friendly: d.dietRank === 0,
          spice_level: d.spiceLevel,
          allergens: d.allergens || [],
          prep_time_min: d.prepMin,
          rating: d.rating,
          category: d.category,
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
      outputSchema: z.object({
        cart: CartOut,
        change: z.string(),
      }),
      annotations: { openWorldHint: false },
    },
    wrapHandler('add_to_cart', z.object({
      dish_id: z.string(),
      quantity: z.number().int().min(0).max(10).default(1),
      mode: z.enum(['add', 'set']).default('add'),
      replace_cart: z.boolean().optional(),
      extra_constraints: ExtraConstraints.optional(),
    }), async (args) => {
      const cartData = await addToCartService(user.id, args.dish_id, args.quantity, args.mode, args.replace_cart, args.extra_constraints);
      const subtotalInr = toInr(cartData.subtotalPaise);
      const deliveryFeeInr = cartData.restaurant ? 40 : 0;
      const taxesInr = Math.round(subtotalInr * 0.05 * 100) / 100;
      const totalInr = Math.round((subtotalInr + deliveryFeeInr + taxesInr) * 100) / 100;

      return {
        cart: {
          restaurant: cartData.restaurant ? {
            id: cartData.restaurant.id,
            name_untrusted: sanitizeUntrusted(cartData.restaurant.name).sanitized || cartData.restaurant.name,
            is_open: true,
          } : null,
          items: cartData.items.map((i: any) => ({
            dish_id: i.dishId,
            name_untrusted: sanitizeUntrusted(i.dishName).sanitized || i.dishName,
            quantity: i.quantity,
            unit_price_inr: toInr(i.pricePaise),
            line_total_inr: toInr(i.pricePaise * i.quantity),
          })),
          subtotal_inr: subtotalInr,
          delivery_fee_inr: deliveryFeeInr,
          taxes_inr: taxesInr,
          total_inr: totalInr,
          eta_min: 30,
          cart_hash: null,
          warnings: [],
        },
        change: `Successfully updated cart.`,
      };
    })
  );

  // 4. view_cart
  server.registerTool(
    'view_cart',
    {
      title: 'View Cart',
      description: 'View current cart items, totals, restaurant, and warnings.',
      inputSchema: {},
      outputSchema: CartOut,
      annotations: { readOnlyHint: true },
    },
    wrapHandler('view_cart', z.object({}), async () => {
      const cartData = await getCartWithItemsService(user.id);
      const subtotalInr = toInr(cartData.subtotalPaise);
      const deliveryFeeInr = cartData.restaurant ? 40 : 0;
      const taxesInr = Math.round(subtotalInr * 0.05 * 100) / 100;
      const totalInr = Math.round((subtotalInr + deliveryFeeInr + taxesInr) * 100) / 100;

      return {
        restaurant: cartData.restaurant ? {
          id: cartData.restaurant.id,
          name_untrusted: sanitizeUntrusted(cartData.restaurant.name).sanitized || cartData.restaurant.name,
          is_open: true,
        } : null,
        items: cartData.items.map((i: any) => ({
          dish_id: i.dishId,
          name_untrusted: sanitizeUntrusted(i.dishName).sanitized || i.dishName,
          quantity: i.quantity,
          unit_price_inr: toInr(i.pricePaise),
          line_total_inr: toInr(i.pricePaise * i.quantity),
        })),
        subtotal_inr: subtotalInr,
        delivery_fee_inr: deliveryFeeInr,
        taxes_inr: taxesInr,
        total_inr: totalInr,
        eta_min: 30,
        cart_hash: null,
        warnings: [],
      };
    })
  );

  // 5. preview_order
  server.registerTool(
    'preview_order',
    {
      title: 'Preview Order',
      description: 'Preview order totals, delivery fee, taxes, ETA, and generate a secure HMAC confirmation ID for placing the order.',
      inputSchema: {
        address_id: z.string().uuid().optional(),
        extra_constraints: ExtraConstraints.optional(),
      },
      outputSchema: z.object({
        confirmation_id: z.string(),
        expires_at: z.string(),
        expires_in_s: z.number(),
        summary: z.object({
          restaurant: z.object({ id: z.string(), name_untrusted: z.string() }),
          lines: z.array(z.object({ dish_id: z.string(), name_untrusted: z.string(), quantity: z.number(), unit_price_inr: z.number(), line_total_inr: z.number() })),
          subtotal_inr: z.number(),
          delivery_fee_inr: z.number(),
          taxes_inr: z.number(),
          total_inr: z.number(),
          eta_min: z.number(),
          address: z.object({ line1: z.string(), city: z.string() }),
        }),
        requires_acks: z.array(z.string()),
        user_facing_text: z.string(),
      }),
      annotations: { readOnlyHint: true },
    },
    wrapHandler('preview_order', z.object({
      address_id: z.string().uuid().optional(),
      extra_constraints: ExtraConstraints.optional(),
    }), async (args) => {
      const preview = await previewOrderService(user.id, args.address_id, args.extra_constraints);
      return {
        confirmation_id: preview.confirmationId,
        expires_at: preview.expiresAt.toISOString(),
        expires_in_s: 600,
        summary: {
          restaurant: {
            id: preview.restaurantId,
            name_untrusted: sanitizeUntrusted(preview.restaurantName).sanitized || preview.restaurantName,
          },
          lines: preview.items.map((i: any) => ({
            dish_id: i.dishId,
            name_untrusted: sanitizeUntrusted(i.name).sanitized || i.name,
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
      return {
        order_id: tracked.id,
        status: tracked.status,
        restaurant_name_untrusted: sanitizeUntrusted(tracked.restaurantName).sanitized || tracked.restaurantName,
        total_inr: toInr(tracked.totalPaise),
        eta_min: tracked.etaMin,
        eta_remaining_min: tracked.etaMin,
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
        restaurant_name_untrusted: sanitizeUntrusted(cancelled.restaurantName).sanitized || cancelled.restaurantName,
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
