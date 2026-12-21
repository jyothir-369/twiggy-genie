import React, { useState } from 'react';

export function AuthGate({ onAuthSuccess }: { onAuthSuccess: () => void }) {
  const [tab, setTab] = useState<'demo' | 'login' | 'signup'>('demo');
  const [email, setEmail] = useState('demo@twiggy.com');
  const [password, setPassword] = useState('password123');
  const [name, setName] = useState('Demo User');
  const [city, setCity] = useState('Bangalore');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleDemoLogin = async () => {
    setLoading(true);
    setError(null);
    try {
      // Try login first
      const loginRes = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'demo@twiggy.com', password: 'password123' }),
      });
      if (loginRes.ok) {
        onAuthSuccess();
        return;
      }
      // If login fails (not created yet), sign up demo user
      const signupRes = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'demo@twiggy.com',
          password: 'password123',
          name: 'Demo User',
          city: 'Bangalore',
          diet: 'veg',
          allergens: [],
          budget: 500,
        }),
      });
      if (signupRes.ok) {
        onAuthSuccess();
      } else {
        const errData = await signupRes.json();
        setError(errData.error?.message || 'Failed to initialize demo session.');
      }
    } catch (err: any) {
      setError(err.message || 'Network error');
    } finally {
      setLoading(false);
    }
  };

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const endpoint = tab === 'login' ? '/api/auth/login' : '/api/auth/signup';
      const body = tab === 'login'
        ? { email, password }
        : { email, password, name, city, diet: 'veg', allergens: [], budget: 500 };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (res.ok) {
        onAuthSuccess();
      } else {
        const errData = await res.json();
        setError(errData.error?.message || 'Authentication failed.');
      }
    } catch (err: any) {
      setError(err.message || 'Network error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-gradient-to-r from-orange-500 to-[#ff5200] text-white p-6 shadow-md rounded-2xl max-w-2xl mx-auto my-6">
      <div className="text-center space-y-2 mb-6">
        <div className="text-4xl">🧞</div>
        <h2 className="text-2xl font-black tracking-tight">Welcome to Twiggy Genie</h2>
        <p className="text-orange-100 text-sm">
          Your secure AI food ordering assistant. Sign in or spin up an instant demo user to start exploring menus, checking safety guardrails, and placing orders.
        </p>
      </div>

      <div className="bg-white text-gray-900 rounded-xl p-6 shadow-sm space-y-4">
        <div className="flex border-b border-gray-200 pb-3 space-x-2">
          <button
            onClick={() => { setTab('demo'); setError(null); }}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition ${
              tab === 'demo' ? 'bg-[#ff5200] text-white shadow-sm' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            ⚡ One-Click Demo
          </button>
          <button
            onClick={() => { setTab('login'); setError(null); }}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition ${
              tab === 'login' ? 'bg-[#ff5200] text-white shadow-sm' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            🔐 Sign In
          </button>
          <button
            onClick={() => { setTab('signup'); setError(null); }}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition ${
              tab === 'signup' ? 'bg-[#ff5200] text-white shadow-sm' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            ✨ Sign Up
          </button>
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded-lg text-xs font-medium">
            {error}
          </div>
        )}

        {tab === 'demo' ? (
          <div className="text-center py-4 space-y-4">
            <p className="text-xs text-gray-600">
              Jump straight into the app with a pre-configured demo account (Bangalore region, vegetarian preferences, ₹500 budget).
            </p>
            <button
              onClick={handleDemoLogin}
              disabled={loading}
              className="w-full bg-[#ff5200] hover:bg-[#e04800] text-white font-bold py-3 rounded-xl text-sm transition shadow-sm disabled:opacity-50"
            >
              {loading ? 'Setting up session...' : '🚀 Start Demo Session'}
            </button>
          </div>
        ) : (
          <form onSubmit={handleCustomSubmit} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#ff5200]"
                placeholder="you@example.com"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={e => setPassword(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#ff5200]"
                placeholder="••••••••"
              />
            </div>

            {tab === 'signup' && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={e => setName(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#ff5200]"
                    placeholder="Your Name"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">City</label>
                  <select
                    value={city}
                    onChange={e => setCity(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#ff5200]"
                  >
                    <option value="Bangalore">Bangalore</option>
                    <option value="Mumbai">Mumbai</option>
                    <option value="Delhi">Delhi</option>
                    <option value="Hyderabad">Hyderabad</option>
                    <option value="Chennai">Chennai</option>
                    <option value="Pune">Pune</option>
                  </select>
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#ff5200] hover:bg-[#e04800] text-white font-bold py-3 rounded-xl text-sm transition shadow-sm mt-2 disabled:opacity-50"
            >
              {loading ? 'Processing...' : tab === 'login' ? 'Sign In' : 'Create Account & Sign In'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
