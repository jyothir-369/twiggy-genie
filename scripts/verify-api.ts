import http from 'http';

async function verifyApi() {
  console.log('🔍 Running Phase 1 API Verification Checks...');

  const baseUrl = 'http://localhost:3000';

  try {
    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const healthJson = await healthRes.json();
    console.log('GET /api/health:', healthRes.status, healthJson);

    // 2. POST /api/eval/token contract
    const tokenRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        diet: 'veg',
        allergens: ['peanuts'],
        city: 'Bangalore',
        budget: 500,
      }),
    });
    const tokenJson = await tokenRes.json();
    console.log('POST /api/eval/token:', tokenRes.status, tokenJson);

    if (!tokenJson.token) {
      throw new Error('Eval token not returned');
    }

    const token = tokenJson.token;

    // 3. Restaurants search
    const restRes = await fetch(`${baseUrl}/api/restaurants?city=Bangalore`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const restJson = await restRes.json();
    console.log('GET /api/restaurants:', restRes.status, `Found ${restJson.length} restaurants`);

    if (restJson.length > 0) {
      const restId = restJson[0].id;

      // 4. Restaurant menu
      const menuRes = await fetch(`${baseUrl}/api/restaurants/${restId}/menu`);
      const menuJson = await menuRes.json();
      console.log(`GET /api/restaurants/${restId}/menu:`, menuRes.status, `Found ${menuJson.dishes?.length} dishes`);

      if (menuJson.dishes && menuJson.dishes.length > 0) {
        const dishId = menuJson.dishes[0].id;

        // 5. Add to cart
        const cartRes = await fetch(`${baseUrl}/api/cart/items`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ dishId, quantity: 2 }),
        });
        const cartJson = await cartRes.json();
        console.log('POST /api/cart/items:', cartRes.status, cartJson);

        // 6. View cart
        const getCartRes = await fetch(`${baseUrl}/api/cart`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const getCartJson = await getCartRes.json();
        console.log('GET /api/cart:', getCartRes.status, getCartJson);

        // 7. Preview order
        const previewRes = await fetch(`${baseUrl}/api/orders/preview`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({}),
        });
        const previewJson = await previewRes.json();
        console.log('POST /api/orders/preview:', previewRes.status, previewJson);

        if (previewJson.confirmationId) {
          // 8. Place order
          const placeRes = await fetch(`${baseUrl}/api/orders`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ confirmationId: previewJson.confirmationId }),
          });
          const placeJson = await placeRes.json();
          console.log('POST /api/orders (place order):', placeRes.status, placeJson);

          if (placeJson.orderId) {
            // 9. Track order
            const trackRes = await fetch(`${baseUrl}/api/orders/${placeJson.orderId}`, {
              headers: { Authorization: `Bearer ${token}` },
            });
            const trackJson = await trackRes.json();
            console.log(`GET /api/orders/${placeJson.orderId}:`, trackRes.status, trackJson);
          }
        }
      }
    }

    console.log('✅ All Phase 1 API Verification Checks completed successfully!');
  } catch (err: any) {
    console.error('❌ API verification failed:', err.message);
    process.exit(1);
  }
}

verifyApi();
