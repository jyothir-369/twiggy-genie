'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AuthGate } from './AuthGate';
import { ProfileBar } from './ProfileBar';

export function AppShell({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const pathname = usePathname();

  const checkAuth = async () => {
    try {
      const res = await fetch('/api/me');
      if (res.ok) {
        const data = await res.json();
        setUser(data);
      } else {
        setUser(null);
      }
    } catch (e) {
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    checkAuth();
  }, []);

  const handleSignOut = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      setUser(null);
      window.location.href = '/';
    } catch (e) {
      console.error(e);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-gray-500 font-semibold text-sm">Loading Twiggy Genie...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <AuthGate onAuthSuccess={checkAuth} />
      </div>
    );
  }

  const isActive = (path: string) => pathname === path || (path === '/genie' && (pathname === '/' || pathname === '/genie'));

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <header className="bg-white border-b border-gray-200 sticky top-0 z-50 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center space-x-8">
            <Link href="/" className="flex items-center space-x-2">
              <span className="text-2xl">🧞</span>
              <span className="font-black text-xl text-[#ff5200] tracking-tight">Twiggy Genie</span>
            </Link>
            <nav className="hidden md:flex space-x-1">
              <Link
                href="/genie"
                className={`px-3 py-2 rounded-lg text-xs font-bold transition ${
                  isActive('/genie') ? 'bg-orange-50 text-[#ff5200]' : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                Genie Chat
              </Link>
              <Link
                href="/restaurants"
                className={`px-3 py-2 rounded-lg text-xs font-bold transition ${
                  isActive('/restaurants') ? 'bg-orange-50 text-[#ff5200]' : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                Browse Restaurants
              </Link>
              <Link
                href="/orders"
                className={`px-3 py-2 rounded-lg text-xs font-bold transition ${
                  isActive('/orders') ? 'bg-orange-50 text-[#ff5200]' : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                My Orders
              </Link>
              <Link
                href="/settings"
                className={`px-3 py-2 rounded-lg text-xs font-bold transition ${
                  isActive('/settings') ? 'bg-orange-50 text-[#ff5200]' : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                Settings & MCP
              </Link>
            </nav>
          </div>

          <div className="flex items-center space-x-4">
            <span className="text-xs font-medium text-gray-700 hidden sm:inline">{user.name || user.email}</span>
            <button
              onClick={handleSignOut}
              className="text-xs font-semibold bg-gray-100 hover:bg-gray-200 text-gray-700 px-3 py-1.5 rounded-lg transition"
            >
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <ProfileBar onProfileUpdated={checkAuth} />

      <main className="flex-1 max-w-7xl w-full mx-auto p-4 md:p-6">
        {children}
      </main>
    </div>
  );
}
