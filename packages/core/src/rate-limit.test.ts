import { describe, expect, it } from "vitest";
import { createRateLimiter } from "./rate-limit";

describe("rate limiter", () => {
  it("refuses after the limit and recovers when the window passes", () => {
    let t = 0;
    const rl = createRateLimiter({ windowMs: 1000, now: () => t });
    expect(rl.hit("a", 2).ok).toBe(true);
    expect(rl.hit("a", 2).ok).toBe(true);
    const third = rl.hit("a", 2);
    expect(third.ok).toBe(false);
    expect(third.retryAfterSeconds).toBe(1);
    expect(rl.hit("b", 2).ok).toBe(true); // keys are independent
    t = 1001;
    expect(rl.hit("a", 2).ok).toBe(true);
  });

  it("allows everything when disabled", () => {
    const rl = createRateLimiter({ enabled: false });
    for (let i = 0; i < 100; i++) expect(rl.hit("a", 1).ok).toBe(true);
  });
});
