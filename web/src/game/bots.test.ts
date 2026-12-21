import { describe, expect, it } from "vitest";
import { botName } from "./bots";

describe("botName", () => {
  it("gives unique nicknames the server accepts (2 to 20 characters)", () => {
    const names = Array.from({ length: 40 }, (_, i) => botName(i));
    expect(new Set(names).size).toBe(40);
    expect(names[0]).toBe("Bot Mèo");
    expect(names[12]).toBe("Bot Mèo 2");
    for (const n of names) expect(n.length).toBeLessThanOrEqual(20);
  });
});
