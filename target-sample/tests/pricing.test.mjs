import assert from "node:assert/strict";
import test from "node:test";

// Mirrors applyDiscountPercent logic to expose the intentional overnight bug for Tirion to fix.
test("discount should reduce the subtotal", async () => {
  const fs = await import("node:fs");
  const source = fs.readFileSync(new URL("../src/pricing.ts", import.meta.url), "utf8");
  assert.ok(
    source.includes("1 - percent / 100"),
    "Expected applyDiscountPercent in src/pricing.ts to subtract percent instead of adding it.",
  );
});
