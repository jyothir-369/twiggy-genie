export function normalizeAllergens(raw: string[]): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.map(a => a.toLowerCase().trim())));
}

export function checkAllergens(userAllergens: string[], dishAllergens: string[]): { hasConflict: boolean; conflictingAllergens: string[] } {
  const normUser = normalizeAllergens(userAllergens);
  const normDish = normalizeAllergens(dishAllergens);
  const conflictingAllergens = normDish.filter(a => normUser.includes(a));
  return {
    hasConflict: conflictingAllergens.length > 0,
    conflictingAllergens,
  };
}
