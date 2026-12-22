import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import i18n from "../i18n";
import { TeamTheme, type BattleMe } from "./HeroSetup";

const themes = { "": { name: "Bình Thường" }, gift: { name: "Thiên Tứ", desc: "g" }, heal: { name: "Hồi Xuân", desc: "h" }, crit: { name: "Bạo Kích", desc: "c" }, share: { name: "Đồng Tâm", desc: "s" } };
beforeEach(async () => {
  await i18n.changeLanguage("vi");
  vi.stubGlobal("fetch", () => Promise.resolve({ json: () => Promise.resolve(themes) }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const state = (over: Partial<BattleMe>): BattleMe =>
  ({ on: true, phase: "lobby", q: 0, captain: { id: "a", name: "An" }, theme: { id: "", name: "Bình Thường", picked: false }, themeCards: null, me: { id: "a" }, ...over }) as BattleMe;

test("the captain draws three cards and picks one of them", async () => {
  const act = vi.fn(() => Promise.resolve());
  const { rerender } = render(<TeamTheme b={state({})} act={act} />);
  fireEvent.click(screen.getByRole("button", { name: /Rút 3 thẻ/ }));
  expect(act).toHaveBeenLastCalledWith({ op: "drawthemes" });

  const themeCards = ["heal", "crit", "gift"];
  rerender(<TeamTheme b={state({ themeCards })} act={act} />);
  const card = await screen.findByRole("radio", { name: /Bạo Kích/ });
  expect(screen.getAllByRole("radio")).toHaveLength(3);
  expect(screen.queryByText("Đồng Tâm")).toBeNull();
  fireEvent.click(card);
  expect(act).toHaveBeenLastCalledWith({ op: "theme", theme: "crit" });

  rerender(<TeamTheme b={state({ themeCards, theme: { id: "crit", name: "Bạo Kích", picked: true } })} act={act} />);
  expect(screen.getByRole("radio", { checked: true }).textContent).toContain("Bạo Kích");
  // from the first question on it is only shown
  rerender(<TeamTheme b={state({ themeCards, phase: "setup", q: 1, theme: { id: "crit", name: "Bạo Kích", picked: true } })} act={act} />);
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.getByText(/Bạo Kích/)).toBeTruthy();
});

test("teammates see the cards but cannot pick", async () => {
  const mate = { me: { id: "b" } } as Partial<BattleMe>;
  const { rerender } = render(<TeamTheme b={state(mate)} act={vi.fn()} />);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByText(/đội trưởng đang chọn/)).toBeTruthy();
  rerender(<TeamTheme b={state({ ...mate, themeCards: ["heal", "crit", "gift"] })} act={vi.fn()} />);
  expect(await screen.findByText("Hồi Xuân")).toBeTruthy();
  expect(screen.queryByRole("radio")).toBeNull();
});
