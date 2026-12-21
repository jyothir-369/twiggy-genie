import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

describe('Seed dataset & mapping', () => {
  it('has valid dataset files', () => {
    const restaurantsPath = path.join(process.cwd(), 'data/restaurants.json');
    const dishesPath = path.join(process.cwd(), 'data/dishes.json');
    expect(fs.existsSync(restaurantsPath)).toBe(true);
    expect(fs.existsSync(dishesPath)).toBe(true);

    const restaurants = JSON.parse(fs.readFileSync(restaurantsPath, 'utf8'));
    const dishes = JSON.parse(fs.readFileSync(dishesPath, 'utf8'));
    expect(restaurants.length).toBeGreaterThan(0);
    expect(dishes.length).toBeGreaterThan(0);
  });
});
