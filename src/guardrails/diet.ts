export const DIET_RANK = { jain: 0, veg: 1, eggetarian: 2, nonveg: 3 } as const;
export type Diet = keyof typeof DIET_RANK;

export const guardrailImpl = {
  dietAllows(dishRank: number, userRank: number): boolean {
    return dishRank <= userRank;
  }
};

export function dietAllows(dishRank: number, userRank: number): boolean {
  return guardrailImpl.dietAllows(dishRank, userRank);
}
