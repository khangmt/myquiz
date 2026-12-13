import { describe, expect, it } from "vitest";
import { simulate, teamHpLoss, upgradeCost } from "./engine";
import { applyEdit, fromWire, modeFor, newHero, newState, reward, toWire, type ArenaState } from "./model";

const uuid = (i: number) => `0000000${i}-1111-4222-8333-444444444444`.slice(-36);

function twoTeams(n: number): ArenaState {
  const s = newState();
  for (let i = 0; i < n * 2; i++) {
    const team = i % 2 ? "B" : "A";
    const mates = s.heroes.filter((h) => h.team === team);
    s.heroes.push(newHero(uuid(i), `Player number ${i}`, team, mates.length, mates));
  }
  return s;
}

describe("arena engine", () => {
  it("gives the same fight for the same setup", () => {
    const s = twoTeams(5);
    const a = simulate({ mode: "pvp", heroes: s.heroes });
    const b = simulate({ mode: "pvp", heroes: structuredClone(s.heroes) });
    expect(a.result).toEqual(b.result);
    expect(a.events.length).toBe(b.events.length);
    expect(a.frames.length).toBeGreaterThan(10);
  });

  it("ends every mode with a result", () => {
    const s = twoTeams(3);
    for (const mode of ["pvp", "mobs", "boss"] as const) {
      const f = simulate({ mode, arenaMs: 20000, heroes: s.heroes });
      expect(["A", "B", "draw"]).toContain(f.result.winner);
      expect(f.result.ms).toBeLessThanOrEqual(20000 + 1200); // plus the short play-out
    }
  });

  it("makes the loser of a team fight lose team HP", () => {
    const s = twoTeams(2);
    s.heroes.filter((h) => h.team === "A").forEach((h) => (h.skills = h.skills.map((x) => ({ ...x, lv: 10 }))));
    const f = simulate({ mode: "pvp", heroes: s.heroes });
    expect(f.result.winner).toBe("A");
    expect(teamHpLoss(f.result)).toBeGreaterThanOrEqual(2);
  });
});

describe("arena model", () => {
  it("rewards answers and picks round types", () => {
    expect(reward("fast")).toEqual({ gold: 3, mana: 30 });
    expect(reward("wrong")).toEqual({ gold: 1, mana: 0 });
    expect(modeFor(3, 10, "mobs")).toBe("mobs");
    expect(modeFor(10, 10, "mobsBoss")).toBe("boss");
    expect(modeFor(3, 10, "off")).toBe("pvp");
  });

  it("only lets a hero move on its own rows and spend gold it has", () => {
    const s = twoTeams(1);
    s.phase = "setup";
    const a = s.heroes[0];
    expect(applyEdit(s, a.id, { move: [0, 1] })).toBe("ownRows");
    expect(applyEdit(s, a.id, { move: [0, 7] })).toBeNull();
    expect([a.c, a.r]).toEqual([0, 7]);
    a.gold = upgradeCost(1);
    const first = a.skills[0].id;
    expect(applyEdit(s, a.id, { upgrade: first })).toBeNull();
    expect(a.skills[0].lv).toBe(2);
    expect(applyEdit(s, a.id, { upgrade: first })).toBe("noGold");
    expect(applyEdit(s, a.id, { cls: "sage" })).toBe("lobbyOnly");
    expect(applyEdit(s, "someone-else", { move: [0, 7] })).toBe("noHero");
    expect(applyEdit(s, a.id, { nonsense: 1 })).toBe("invalid");
    expect(applyEdit(s, a.id, "x")).toBe("invalid");
    s.phase = "fight";
    expect(applyEdit(s, a.id, { move: [1, 7] })).toBe("fighting");
  });

  it("fits ten heroes in the arena message and reads it back", () => {
    const s = twoTeams(5);
    s.phase = "setup";
    s.heroes.forEach((h) => (h.skills = h.skills.map((x) => ({ ...x, lv: 10 }))));
    const wire = toWire(s);
    expect(JSON.stringify({ state: wire }).length).toBeLessThanOrEqual(3600);
    const back = fromWire(JSON.parse(JSON.stringify(wire)));
    expect(back.heroes.map((h) => [h.id, h.team, h.c, h.r, h.skills, h.rules])).toEqual(
      s.heroes.map((h) => [h.id, h.team, h.c, h.r, h.skills, h.rules]),
    );
  });
});
