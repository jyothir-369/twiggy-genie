import { env } from './env';

let mockNow: Date | null = null;

export const clock = {
  now(): Date {
    if (env.EVAL_MODE && mockNow) {
      return new Date(mockNow);
    }
    return new Date();
  },
  setMockNow(d: Date | null) {
    mockNow = d;
  },
};
