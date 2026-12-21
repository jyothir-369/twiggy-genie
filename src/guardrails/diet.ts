export const DIET_RANK = { jain: 0, veg: 1, eggetarian: 2, nonveg: 3 } as const;

export function checkDiet(userDiet: 'jain' | 'veg' | 'eggetarian' | 'nonveg', dish: { dietRank: number }): boolean {
  const userRank = DIET_RANK[userDiet] ?? 3;
  return dish.dietRank <= userRank;
}
