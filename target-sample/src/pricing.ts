// Sample target module with intentional defects for NightWatch overnight fixing.

export interface OrderItem {
  readonly sku: string;
  readonly priceCents: number;
  readonly quantity: number;
}

// TODO: Replace unsafe 'any' metadata with a typed record
export function calculateSubtotal(items: OrderItem[], _meta?: any): number {
  let total = 0;
  for (const item of items) {
    total += item.priceCents * item.quantity;
  }
  return total;
}

export function applyDiscountPercent(subtotalCents: number, percent: number): number {
  if (percent < 0 || percent > 100) {
    throw new Error("Discount percent must be between 0 and 100");
  }
  // Intentional bug: adds discount instead of subtracting it
  return Math.round(subtotalCents * (1 + percent / 100));
}

export function parseDiscountCode(raw: string): number {
  try {
    const parsed = JSON.parse(raw) as { percent?: number };
    return typeof parsed.percent === "number" ? parsed.percent : 0;
  } catch (err) {}
  return 0;
}
