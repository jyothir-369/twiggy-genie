'use client';

import React, { useState, useEffect } from 'react';
import { AppShell } from '@/components/AppShell';

export default function SettingsPage() {
  const [profile, setProfile] = useState<any>(null);
  const [addresses, setAddresses] = useState<any[]>([]);
  const [tokens, setTokens] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);

  // Profile form
  const [name, setName] = useState('');
  const [diet, setDiet] = useState('veg');
  const [allergens, setAllergens] = useState('');
  const [budget, setBudget] = useState(500);
  const [city, setCity] = useState('Bangalore');

  // Address form
  const [addrLabel, setAddrLabel] = useState('Home');
  const [addrLine1, setAddrLine1] = useState('');
  const [addrCity, setAddrCity] = useState('Bangalore');
  const [addrLat, setAddrLat] = useState('');
  const [addrLng, setAddrLng] = useState('');

  const fetchData = async () => {
    try {
      const [meRes, addrRes, tokenRes] = await Promise.all([
        fetch('/api/me'),
        fetch('/api/me/addresses'),
        fetch('/api/tokens'),
      ]);

      if (meRes.ok) {
        const data = await meRes.json();
        setProfile(data);
        const p = data.profile || data;
        setName(data.name || '');
        setDiet(p.diet || 'veg');
        setAllergens((p.allergens || []).join(', '));
        setBudget(((p.budgetPaise || data.budgetPaise) || 50000) / 100);
        setCity(data.city || 'Bangalore');
      }

      if (addrRes.ok) {
        const data = await addrRes.json();
        setAddresses(data.addresses || []);
      }

      if (tokenRes.ok) {
        const data = await tokenRes.json();
        setTokens(data.tokens || []);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    try {
      const res = await fetch('/api/me', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name,
          diet,
          allergens: allergens.split(',').map(s => s.trim()).filter(Boolean),
          budgetPaise: Math.round(Number(budget) * 100),
          city,
        }),
      });
      if (res.ok) {
        setMessage('Profile updated successfully!');
        await fetchData();
      } else {
        const err = await res.json();
        setMessage(`Error updating profile: ${err.error?.message}`);
      }
    } catch (e: any) {
      setMessage(`Error: ${e.message}`);
    }
  };

  const handleAddAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    try {
      if (!addrLat || !addrLat.trim() || !addrLng || !addrLng.trim()) {
        setMessage('Error adding address: Latitude and longitude coordinates cannot be blank.');
        return;
      }
      const latNum = Number(addrLat);
      const lngNum = Number(addrLng);
      if (isNaN(latNum) || isNaN(lngNum) || latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) {
        setMessage('Error adding address: Precise valid latitude and longitude coordinates are required (city-centre fallback is not allowed).');
        return;
      }

      const res = await fetch('/api/me/addresses', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          label: addrLabel,
          line1: addrLine1,
          city: addrCity,
          lat: latNum,
          lng: lngNum,
          isDefault: true,
        }),
      });
      if (res.ok) {
        setMessage('Address added successfully!');
        setAddrLine1('');
        setAddrLat('');
        setAddrLng('');
        await fetchData();
      } else {
        const err = await res.json();
        setMessage(`Error adding address: ${err.error?.message}`);
      }
    } catch (e: any) {
      setMessage(`Error: ${e.message}`);
    }
  };

  const handleGenerateToken = async () => {
    setMessage(null);
    try {
      const res = await fetch('/api/tokens', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setMessage(`New MCP token generated: ${data.token} (Copy now, it won't be shown again!)`);
        await fetchData();
      }
    } catch (e: any) {
      setMessage(`Error: ${e.message}`);
    }
  };

  const handleDeleteToken = async (tokenId: string) => {
    setMessage(null);
    try {
      const res = await fetch(`/api/tokens/${tokenId}`, { method: 'DELETE' });
      if (res.ok) {
        setMessage('MCP token revoked.');
        await fetchData();
      }
    } catch (e: any) {
      setMessage(`Error: ${e.message}`);
    }
  };

  const mcpConfigSnippet = JSON.stringify({
    mcpServers: {
      "twiggy-genie": {
        command: "npx",
        args: ["-y", "twiggy-genie-mcp"],
        env: {
          TWIGGY_API_URL: typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000',
          TWIGGY_BEARER_TOKEN: tokens.find(t => !t.revokedAt) ? "<YOUR_BEARER_TOKEN>" : "generate-token-above"
        }
      }
    }
  }, null, 2);

  return (
    <AppShell>
      <div className="space-y-6 max-w-4xl mx-auto">
        <div>
          <h1 className="text-xl font-black text-gray-900">Settings, Profile & MCP Tokens</h1>
          <p className="text-xs text-gray-500">Manage your dietary safety profile, saved delivery addresses, and Model Context Protocol (MCP) authentication tokens.</p>
        </div>

        {message && (
          <div className="bg-orange-50 border border-orange-200 text-orange-800 px-4 py-3 rounded-xl text-xs font-semibold break-all">
            {message}
          </div>
        )}

        {loading ? (
          <div className="text-center py-12 text-xs text-gray-500">Loading settings...</div>
        ) : (
          <div className="space-y-6">
            {/* Dietary Profile Editor */}
            <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm space-y-4">
              <h2 className="text-sm font-bold text-gray-900">Dietary Safety Profile</h2>
              <form onSubmit={handleUpdateProfile} className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Name</label>
                  <input
                    type="text"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">City</label>
                  <select
                    value={city}
                    onChange={e => setCity(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2"
                  >
                    <option value="Bangalore">Bangalore</option>
                    <option value="Mumbai">Mumbai</option>
                    <option value="Delhi">Delhi</option>
                    <option value="Hyderabad">Hyderabad</option>
                    <option value="Chennai">Chennai</option>
                    <option value="Pune">Pune</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Diet Preference</label>
                  <select
                    value={diet}
                    onChange={e => setDiet(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 capitalize"
                  >
                    <option value="jain">Jain</option>
                    <option value="veg">Veg</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-Veg</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Allergens (comma separated)</label>
                  <input
                    type="text"
                    value={allergens}
                    onChange={e => setAllergens(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2"
                    placeholder="peanut, dairy"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-gray-700 mb-1">Hard Budget Cap (₹)</label>
                  <input
                    type="number"
                    value={budget}
                    onChange={e => setBudget(Number(e.target.value))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    className="w-full bg-[#ff5200] hover:bg-[#e04800] text-white font-bold py-2.5 rounded-lg transition"
                  >
                    Save Profile
                  </button>
                </div>
              </form>
            </div>

            {/* Saved Addresses */}
            <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm space-y-4">
              <h2 className="text-sm font-bold text-gray-900">Saved Delivery Addresses</h2>
              <div className="space-y-2">
                {addresses.map(a => (
                  <div key={a.id} className="flex justify-between items-center p-3 rounded-xl border border-gray-100 bg-gray-50 text-xs">
                    <div>
                      <span className="font-bold text-gray-900">{a.label}</span>
                      <p className="text-gray-500 mt-0.5">{a.line1}, {a.city}</p>
                    </div>
                    {a.isDefault && (
                      <span className="bg-orange-100 text-orange-800 px-2 py-0.5 rounded font-bold text-[10px]">Default</span>
                    )}
                  </div>
                ))}
              </div>

              <form onSubmit={handleAddAddress} className="grid grid-cols-1 md:grid-cols-6 gap-3 pt-3 border-t border-gray-100 text-xs">
                <input
                  type="text"
                  placeholder="Label (Home, Work)"
                  value={addrLabel}
                  onChange={e => setAddrLabel(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2"
                />
                <input
                  type="text"
                  placeholder="Street Address / Line 1"
                  required
                  value={addrLine1}
                  onChange={e => setAddrLine1(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2"
                />
                <select
                  value={addrCity}
                  onChange={e => setAddrCity(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2"
                >
                  <option value="Bangalore">Bangalore</option>
                  <option value="Mumbai">Mumbai</option>
                  <option value="Delhi">Delhi</option>
                  <option value="Hyderabad">Hyderabad</option>
                  <option value="Chennai">Chennai</option>
                  <option value="Pune">Pune</option>
                </select>
                <input
                  type="number"
                  step="any"
                  placeholder="Latitude (e.g. 12.9716)"
                  required
                  value={addrLat}
                  onChange={e => setAddrLat(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Longitude (e.g. 77.5946)"
                  required
                  value={addrLng}
                  onChange={e => setAddrLng(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2"
                />
                <button
                  type="submit"
                  className="bg-gray-900 hover:bg-black text-white font-bold py-2 rounded-lg transition"
                >
                  Add Address
                </button>
              </form>
            </div>

            {/* MCP Bearer Tokens & Config */}
            <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm space-y-4">
              <div className="flex justify-between items-center">
                <h2 className="text-sm font-bold text-gray-900">MCP Bearer Tokens & Integration</h2>
                <button
                  onClick={handleGenerateToken}
                  className="bg-[#ff5200] hover:bg-[#e04800] text-white font-bold text-xs px-3 py-2 rounded-lg transition"
                >
                  + Generate New MCP Token
                </button>
              </div>

              <div className="space-y-2">
                {tokens.map(t => (
                  <div key={t.id} className="flex justify-between items-center p-3 rounded-xl border border-gray-100 bg-gray-50 text-xs">
                    <div>
                      <span className="font-mono text-gray-600">Hash: {t.tokenHash.slice(0, 16)}...</span>
                      <p className="text-[11px] text-gray-400 mt-0.5">Expires: {new Date(t.expiresAt).toLocaleDateString()} {t.revokedAt ? '• (Revoked)' : ''}</p>
                    </div>
                    {!t.revokedAt && (
                      <button
                        onClick={() => handleDeleteToken(t.id)}
                        className="text-red-600 hover:text-red-800 font-semibold"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="pt-3 border-t border-gray-100 space-y-2">
                <label className="block text-xs font-semibold text-gray-700">Copy-Pasteable MCP Config (`/mcp` snippet)</label>
                <textarea
                  readOnly
                  rows={6}
                  value={mcpConfigSnippet}
                  className="w-full font-mono text-[11px] bg-gray-900 text-green-400 p-3 rounded-xl focus:outline-none"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
