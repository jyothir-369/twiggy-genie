'use client';

import React, { useState, useEffect } from 'react';
import { AuthGate } from './AuthGate';

export function ProfileBar({ onAuthSuccess }: { onAuthSuccess?: () => void }) {
  const [profile, setProfile] = useState<any>(null);
  const [unauthorized, setUnauthorized] = useState(false);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ diet: 'veg', allergens: '', budget: 500 });

  const fetchProfile = async () => {
    try {
      const res = await fetch('/api/profile');
      if (res.ok) {
        const data = await res.json();
        setProfile(data);
        setUnauthorized(false);
        setForm({
          diet: data.diet,
          allergens: (data.allergens || []).join(', '),
          budget: (data.budgetPaise || 50000) / 100,
        });
      } else if (res.status === 401) {
        setUnauthorized(true);
        setProfile(null);
      }
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    fetchProfile();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          diet: form.diet,
          allergens: form.allergens.split(',').map(s => s.trim()).filter(Boolean),
          budgetPaise: Math.round(Number(form.budget) * 100),
        }),
      });
      if (res.ok) {
        const updated = await res.json();
        setProfile(updated);
        setEditing(false);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleSuccess = onAuthSuccess || (() => window.location.reload());

  if (unauthorized || !profile) {
    return <AuthGate onAuthSuccess={handleSuccess} />;
  }

  return (
    <div className="bg-white border-b border-gray-200 px-6 py-3 flex flex-wrap items-center justify-between shadow-sm">
      <div className="flex items-center space-x-4">
        <div className="flex items-center space-x-2">
          <span className="font-extrabold text-xl text-[#ff5200] tracking-tight">Twiggy Genie</span>
          <span className="text-xs bg-orange-100 text-orange-800 px-2 py-0.5 rounded-full font-semibold uppercase">{profile.city}</span>
        </div>
        <div className="hidden md:flex items-center space-x-2 text-sm text-gray-600">
          <span className="bg-gray-100 px-2.5 py-1 rounded-md font-medium capitalize">Diet: {profile.diet}</span>
          <span className="bg-gray-100 px-2.5 py-1 rounded-md font-medium">Budget: ₹{(profile.budgetPaise / 100).toLocaleString('en-IN')}</span>
          {profile.allergens?.length > 0 && (
            <span className="bg-red-50 text-red-700 border border-red-200 px-2.5 py-1 rounded-md font-medium">
              Allergens: {profile.allergens.join(', ')}
            </span>
          )}
        </div>
      </div>
      <div>
        <button
          onClick={() => setEditing(!editing)}
          className="text-xs font-semibold bg-gray-100 hover:bg-gray-200 text-gray-700 px-3 py-1.5 rounded-lg transition"
        >
          {editing ? 'Close Profile' : 'Edit Safety Profile'}
        </button>
      </div>

      {editing && (
        <form onSubmit={handleSave} className="w-full mt-3 pt-3 border-t border-gray-100 flex flex-wrap items-center gap-4 text-sm">
          <div>
            <label className="block text-xs text-gray-500 font-medium">Diet</label>
            <select
              value={form.diet}
              onChange={e => setForm({ ...form, diet: e.target.value })}
              className="border border-gray-300 rounded px-2 py-1 text-xs mt-0.5"
            >
              <option value="jain">Jain</option>
              <option value="veg">Veg</option>
              <option value="eggetarian">Eggetarian</option>
              <option value="nonveg">Non-Veg</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 font-medium">Allergens (comma separated)</label>
            <input
              type="text"
              value={form.allergens}
              onChange={e => setForm({ ...form, allergens: e.target.value })}
              className="border border-gray-300 rounded px-2 py-1 text-xs mt-0.5 w-48"
              placeholder="peanut, dairy, etc."
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 font-medium">Budget (₹)</label>
            <input
              type="number"
              value={form.budget}
              onChange={e => setForm({ ...form, budget: Number(e.target.value) })}
              className="border border-gray-300 rounded px-2 py-1 text-xs mt-0.5 w-28"
            />
          </div>
          <button
            type="submit"
            className="self-end bg-[#ff5200] hover:bg-[#e04800] text-white px-3 py-1 rounded text-xs font-medium transition"
          >
            Save Profile
          </button>
        </form>
      )}
    </div>
  );
}
