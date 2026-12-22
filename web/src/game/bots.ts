// Test bots the host adds from the lobby: each one is an ordinary player socket run by the host's
// page. They answer every question (a random option, a few seconds in) and, in Battle Mode, pick a
// hero, spend their gold and press Ready; a bot captain draws and picks the theme. They leave when the host page closes.
// shortcut: bots live in the host's browser tab, so they stop if it closes; move them to the server
// if hosts need bots that outlive the page.
import type { BattleMe } from "../battle/HeroSetup";
import type { QuestionStart } from "../generated/QuestionStart";
import type { ServerPush } from "../generated/ServerPush";
import { GameSocket } from "./socket";

const RACES = ["nhan", "linh", "thu", "ma", "long"];
const NAMES = ["Mèo", "Cáo", "Gấu", "Hổ", "Thỏ", "Sói", "Rồng", "Cú", "Ong", "Cá", "Nai", "Khỉ"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The n-th bot's nickname: "Bot Mèo", ..., "Bot Mèo 2" after the first round of names. */
export function botName(n: number): string {
  const round = Math.floor(n / NAMES.length);
  return `Bot ${NAMES[n % NAMES.length]}${round ? ` ${round + 1}` : ""}`;
}

class Bot {
  private socket: GameSocket;
  private me: BattleMe | null = null;
  private lastQ = -1;
  private picked = false;
  private busy = false;

  constructor(
    private pin: string,
    private n: number,
  ) {
    this.socket = new GameSocket({ onOpen: () => void this.join(), onPush: (p) => this.onPush(p) });
  }

  private async act(a: { op: string } & Record<string, unknown>) {
    await sleep(200); // stay under the server's 10 requests a second per socket
    return this.socket.request({ t: "battle:act", d: { a } }).then(
      () => true,
      () => false,
    );
  }

  private async join() {
    // the same device id each time, so a reconnect takes the bot's place back
    await this.socket
      .request({ t: "player:join", d: { pin: this.pin, nickname: botName(this.n), deviceId: `bot-${this.n}-${this.pin}` } })
      .catch(() => {});
  }

  private onPush(p: ServerPush) {
    if (p.t === "question:start") void this.answer(p.d);
    else if (p.t === "battle:me") {
      this.me = p.d as BattleMe;
      void this.hero();
    } else if (p.t === "game:ended" || p.t === "player:kicked") this.close();
  }

  private async answer(q: QuestionStart) {
    if (q.index === this.lastQ) return;
    this.lastQ = q.index;
    const wait = Math.max(0, q.startsAt - this.socket.serverNow()) + 2500 + Math.random() * Math.min(8000, q.timeLimit * 400);
    await sleep(wait);
    const o = q.options[Math.floor(Math.random() * q.options.length)];
    await this.socket
      .request({ t: "answer:submit", d: o ? { index: q.index, optionIds: [o.id], text: null } : { index: q.index, optionIds: [], text: "?" } })
      .catch(() => {});
  }

  private async hero() {
    const b = this.me;
    if (!b?.on || !b.me || this.busy) return;
    this.busy = true;
    try {
      if (!this.picked && !b.me.race) {
        this.picked = await this.act({ op: "pick", race: RACES[this.n % RACES.length] });
      }
      if (b.phase === "lobby") await this.theme();
      if (b.phase !== "setup" || !b.owner || b.me.ready) return;
      await sleep(1500 + Math.random() * 2000);
      // buy what the gold allows (the server refuses the rest), then spend the free points
      for (let k = 0; k < 6; k++) {
        const shop = this.me?.me?.shop ?? [];
        let bought = false;
        for (let i = 0; i < shop.length && !bought; i++) if (shop[i]) bought = await this.act({ op: "buy", i });
        if (!bought) break;
      }
      for (let k = 0; k < 100 && (this.me?.freePoints ?? 0) > 0; k++) {
        if (!(await this.act({ op: "point", attr: ["str", "int", "agi"][k % 3], d: 1 }))) break;
      }
      await this.act({ op: "ready", on: true });
    } finally {
      this.busy = false;
    }
  }

  /** A bot captain draws the team's theme cards and picks one of them. */
  private async theme() {
    const mine = () => this.me?.phase === "lobby" && !!this.me.me && this.me.captain?.id === this.me.me.id && !this.me.theme?.picked;
    if (!mine()) return;
    if (!this.me?.themeCards) await this.act({ op: "drawthemes" });
    const cards = this.me?.themeCards ?? [];
    if (mine() && cards.length) await this.act({ op: "theme", theme: cards[Math.floor(Math.random() * cards.length)] });
  }

  close() {
    this.socket.close();
  }
}

/** The bots of one host page. */
export class Bots {
  private list: Bot[] = [];
  constructor(private pin: string) {}

  get count() {
    return this.list.length;
  }

  add(k: number) {
    for (let i = 0; i < k; i++) this.list.push(new Bot(this.pin, this.list.length));
  }

  closeAll() {
    this.list.forEach((b) => b.close());
    this.list = [];
  }
}
