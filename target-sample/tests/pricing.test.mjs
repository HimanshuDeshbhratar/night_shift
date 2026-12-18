import assert from "node:assert/strict";
import test from "node:test";
import { applyDiscountPercent } from "../src/pricing.ts";

test("discount should reduce the subtotal", () => {
  assert.equal(applyDiscountPercent(1000, 20), 800);
});
