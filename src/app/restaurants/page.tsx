'use client';

import React, { useState, useEffect } from 'react';
import { AppShell } from '@/components/AppShell';

export default function RestaurantsPage() {
  const [restaurants, setRestaurants] = useState<any[]>([]);
  const [selectedRestaurant, setSelectedRestaurant] = useState<any>(null);
  const [menuData, setMenuData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [menuLoading, setMenuLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    fetchRestaurants();
  }, []);

  const fetchRestaurants = async () => {
    try {
      const res = await fetch('/api/restaurants');
      if (res.ok) {
        const data = await res.json();
        setRestaurants(data.restaurants || []);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleSelectRestaurant = async (r: any) => {
    setSelectedRestaurant(r);
    setMenuLoading(true);
    setMenuData(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/restaurants/${r.id}/menu`);
      if (res.ok) {
        const data = await res.json();
        setMenuData(data);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setMenuLoading(false);
    }
  };

  const getDisplayPrice = (d: any) => {
    const p = d.pricePaise ?? d.price_paise ?? d.pricepaise;
    const inr = d.price_inr ?? d.priceInr;
    if (typeof p === 'number' && Number.isFinite(p) && p >= 0) {
      return `₹${p / 100}`;
    }
    if (typeof inr === 'number' && Number.isFinite(inr) && inr >= 0) {
      return `₹${inr}`;
    }
    return 'Price Unavailable';
  };

  const handleAddToCart = async (dishId: string) => {
    setMessage(null);
    try {
      const res = await fetch('/api/cart/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dishId, quantity: 1, mode: 'add' }),
      });
      if (res.ok) {
        setMessage('Added dish to cart successfully!');
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('twiggy-cart-refresh'));
        }
      } else {
        const err = await res.json();
        setMessage(`Error adding to cart: ${err.error?.message || 'Violation or error'}`);
      }
    } catch (e: any) {
      setMessage(`Error: ${e.message}`);
    }
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-black text-gray-900">Browse Restaurants & Menus</h1>
          <p className="text-xs text-gray-500">Explore nearby restaurants, inspect safe menu items filtered by your dietary profile, and add dishes to your cart.</p>
        </div>

        {message && (
          <div className="bg-orange-50 border border-orange-200 text-orange-800 px-4 py-3 rounded-xl text-xs font-semibold">
            {message}
          </div>
        )}

        {loading ? (
          <div className="text-center py-12 text-xs text-gray-500">Loading restaurants...</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-1 space-y-3 max-h-[75vh] overflow-y-auto pr-2">
              <h2 className="text-xs font-bold uppercase text-gray-500 tracking-wider">Restaurants ({restaurants.length})</h2>
              {restaurants.map(r => (
                <div
                  key={r.id}
                  onClick={() => handleSelectRestaurant(r)}
                  className={`p-4 rounded-xl border cursor-pointer transition bg-white shadow-sm hover:border-[#ff5200] ${
                    selectedRestaurant?.id === r.id ? 'border-[#ff5200] ring-2 ring-orange-100' : 'border-gray-200'
                  }`}
                >
                  <div className="flex justify-between items-start">
                    <h3 className="font-bold text-gray-900 text-sm">{r.name}</h3>
                    <span className="text-[10px] bg-green-100 text-green-800 px-2 py-0.5 rounded-full font-bold">⭐ {r.rating}</span>
                  </div>
                  <p className="text-xs text-gray-500 mt-1 capitalize">{r.city} • {(r.cuisines || []).join(', ')}</p>
                  <div className="flex justify-between items-center mt-3 text-[11px] text-gray-500">
                    <span>ETA: {r.etaMinutes || 30} mins</span>
                    <span className="font-semibold text-[#ff5200]">View Menu →</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="md:col-span-2 bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
              {!selectedRestaurant ? (
                <div className="text-center py-24 text-gray-400 text-xs">
                  <div className="text-3xl mb-2">🍽️</div>
                  Select a restaurant from the left to view its menu.
                </div>
              ) : menuLoading ? (
                <div className="text-center py-24 text-gray-500 text-xs">Loading menu...</div>
              ) : menuData ? (
                <div className="space-y-6">
                  <div className="border-b border-gray-100 pb-4 flex justify-between items-center">
                    <div>
                      <h2 className="text-lg font-black text-gray-900">{menuData.restaurant.name}</h2>
                      <p className="text-xs text-gray-500">{menuData.restaurant.description}</p>
                    </div>
                    {menuData.hidden_unsafe_count > 0 && (
                      <span className="text-[11px] bg-red-50 text-red-700 border border-red-200 px-2.5 py-1 rounded-lg font-medium">
                        🛡️ {menuData.hidden_unsafe_count} unsafe/filtered dishes hidden/withheld by guardrails
                      </span>
                    )}
                  </div>

                  {(() => {
                    const allDishes = menuData.dishes || [];
                    const safeDishes = allDishes.filter((d: any) => (d.allergensKnown ?? d.allergens_known) === true);
                    const unverifiedDishesFromMenu = allDishes.filter((d: any) => (d.allergensKnown ?? d.allergens_known) !== true);

                    const rawWithheld = menuData.withheld_dishes || [];
                    const withheldIds = new Set(rawWithheld.map((d: any) => d.id));
                    const additionalUnverified = unverifiedDishesFromMenu
                      .filter((d: any) => !withheldIds.has(d.id))
                      .map((d: any) => ({
                        ...d,
                        withholding_reasons: [
                          ...(d.withholding_reasons || d.withholdingReasons || []),
                          { reason: 'ALLERGEN_UNKNOWN', code: 'ALLERGEN_UNKNOWN' }
                        ]
                      }));
                    const combinedWithheldDishes = [...rawWithheld, ...additionalUnverified];

                    return (
                      <>
                        <div className="space-y-3 max-h-[40vh] overflow-y-auto pr-1">
                          <h3 className="text-xs font-bold uppercase text-gray-500 tracking-wider">Filtered Safe Menu Dishes ({safeDishes.length})</h3>
                          {safeDishes.length === 0 ? (
                            <p className="text-xs text-gray-500 italic py-4">No available safe dishes matching your profile at this restaurant.</p>
                          ) : (
                            safeDishes.map((d: any) => {
                              const isAllergenKnown = (d.allergensKnown ?? d.allergens_known ?? false) === true;
                              return (
                                <div key={d.id} className="flex items-center justify-between p-3 rounded-xl border border-gray-100 hover:bg-gray-50 transition">
                                  <div className="flex-1 pr-4">
                                    <div className="flex items-center space-x-2 flex-wrap gap-1">
                                      <h4 className="font-bold text-gray-900 text-xs">{d.name_untrusted ?? '[Filtered]'}</h4>
                                      <span className="text-[10px] bg-gray-100 text-gray-600 px-2 py-0.5 rounded font-medium">{d.category}</span>
                                      {!isAllergenKnown && (
                                        <span className="text-[10px] bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded font-medium">
                                          ⚠️ Allergen info unverified
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[11px] text-gray-500 mt-0.5 line-clamp-1">{d.description_untrusted ?? ''}</p>
                                    <p className="text-xs font-extrabold text-gray-900 mt-1">{getDisplayPrice(d)}</p>
                                  </div>
                                  <button
                                    onClick={() => handleAddToCart(d.id)}
                                    className="bg-[#ff5200] hover:bg-[#e04800] text-white font-bold text-xs px-3 py-2 rounded-lg transition shadow-sm"
                                  >
                                    + Add to Cart
                                  </button>
                                </div>
                              );
                            })
                          )}
                        </div>

                        {combinedWithheldDishes.length > 0 && (
                          <div className="space-y-3 max-h-[35vh] overflow-y-auto pr-1 pt-4 border-t border-gray-100">
                            <div className="flex items-center justify-between">
                              <h3 className="text-xs font-bold uppercase text-amber-700 tracking-wider">
                                ⚠️ Withheld / Unverified Dishes ({combinedWithheldDishes.length})
                              </h3>
                              <span className="text-[10px] text-amber-800 bg-amber-50 px-2 py-0.5 rounded font-semibold">
                                Not verified as safe — Add to Cart Disabled
                              </span>
                            </div>
                            <div className="bg-amber-50/50 border border-amber-200 p-2.5 rounded-xl text-[11px] text-amber-900">
                              These items failed diet, allergen, spice, or availability guardrails (or have unverified allergen metadata). They are displayed for inspection only and cannot be added to cart.
                            </div>
                            {combinedWithheldDishes.map((d: any) => {
                              const hasUnknownMeta = !(d.allergensKnown ?? d.allergens_known ?? false);
                              return (
                                <div key={d.id} className="flex items-center justify-between p-3 rounded-xl border border-amber-200/60 bg-white opacity-85">
                                  <div className="flex-1 pr-4">
                                    <div className="flex items-center space-x-2 flex-wrap gap-1">
                                      <h4 className="font-bold text-gray-900 text-xs">{d.name_untrusted ?? '[Filtered]'}</h4>
                                      <span className="text-[10px] bg-gray-100 text-gray-600 px-2 py-0.5 rounded font-medium">{d.category}</span>
                                      {hasUnknownMeta && (
                                        <span className="text-[10px] bg-amber-100 text-amber-900 border border-amber-300 px-2 py-0.5 rounded font-bold">
                                          ⚠️ Unknown Allergen Metadata
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[11px] text-gray-500 mt-0.5 line-clamp-1">{d.description_untrusted ?? ''}</p>
                                    <p className="text-xs font-extrabold text-gray-900 mt-1">{getDisplayPrice(d)}</p>
                                    <div className="mt-1 flex flex-wrap gap-1">
                                      {(d.withholding_reasons || d.withholdingReasons || []).map((r: any, idx: number) => (
                                        <span key={idx} className="text-[10px] bg-red-50 text-red-700 border border-red-200 px-2 py-0.5 rounded font-medium">
                                          {r.reason || r.code}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                  <button
                                    disabled
                                    title="Add to Cart disabled — item withheld by safety guardrails"
                                    className="bg-gray-200 text-gray-400 font-bold text-xs px-3 py-2 rounded-lg cursor-not-allowed"
                                  >
                                    Add Disabled
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
