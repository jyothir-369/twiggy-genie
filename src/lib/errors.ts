export type ErrorCode =
  | 'UNAUTHENTICATED'
  | 'NOT_FOUND'
  | 'VALIDATION'
  | 'RESTAURANT_CLOSED'
  | 'OUT_OF_DELIVERY_RANGE'
  | 'DISH_UNAVAILABLE'
  | 'ALLERGEN_VIOLATION'
  | 'ALLERGEN_UNKNOWN'
  | 'DIET_VIOLATION'
  | 'CART_RESTAURANT_CONFLICT'
  | 'CART_EMPTY'
  | 'CART_CHANGED'
  | 'BUDGET_EXCEEDED'
  | 'CONFIRMATION_INVALID'
  | 'CONFIRMATION_EXPIRED'
  | 'CONFIRMATION_USED'
  | 'CONFIRMATION_VOID'
  | 'ACK_REQUIRED'
  | 'ORDER_NOT_CANCELLABLE'
  | 'RATE_LIMITED'
  | 'SPICE_EXCEEDED'
  | 'PRICE_EXCEEDED'
  | 'INTERNAL_ERROR';

export class DomainError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public hint?: string,
    public details?: Record<string, any>
  ) {
    super(message);
    this.name = 'DomainError';
    Object.setPrototypeOf(this, DomainError.prototype);
  }
}
