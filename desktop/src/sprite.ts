/**
 * Sprite engine. Tomo moves ONLY through real spritesheet frames at their native timings.
 * There is no bob, bounce, scale or rotation added on top. The one extra movement is a
 * horizontal position change while he walks with the run rows (handled by the caller).
 */
export const CW = 192;
export const CH = 208;
export const FIG = 171; // visible figure height inside a cell
export const FEET = 199; // y of his feet inside a cell

const rep = (n: number, v: number): number[] => Array.from({ length: n }, () => v);

export interface Anim {
  /** Row in the main sheet, or a strip file under /sprites. */
  row?: number;
  strip?: string;
  n: number;
  d: number[];
}

export const SHEET = { url: "/sprites/tomo-sprites.webp", w: CW * 8, h: CH * 11 };

export const ANIM = {
  idle: { row: 0, n: 6, d: [2000, 880, 820, 880, 820, 2600] },
  "run-right": { row: 1, n: 8, d: [...rep(7, 120), 220] },
  "run-left": { row: 2, n: 8, d: [...rep(7, 120), 220] },
  wave: { row: 3, n: 4, d: [140, 140, 140, 280] },
  jump: { row: 4, n: 5, d: [140, 140, 140, 140, 280] },
  waiting: { row: 6, n: 6, d: [...rep(5, 150), 280] },
  working: { row: 7, n: 6, d: [...rep(5, 150), 280] },
  review: { row: 8, n: 6, d: [...rep(5, 150), 280] },
  point: { strip: "point", n: 6, d: rep(6, 130) },
  surprised: { strip: "surprised", n: 6, d: [90, 90, 120, 160, 160, 300] },
  cheer: { strip: "cheer", n: 8, d: rep(8, 110) },
  sad: { strip: "sad", n: 8, d: [...rep(7, 160), 400] },
  think: { strip: "think", n: 8, d: rep(8, 170) },
  sleep: { strip: "sleep", n: 8, d: rep(8, 260) },
  chart: { strip: "chart", n: 8, d: [...rep(7, 150), 400] },
} satisfies Record<string, Anim>;

export type AnimName = keyof typeof ANIM;

export class Sprite {
  private i = 0;
  private t = 0;
  private a: Anim | null = null;
  private once = false;
  private cb: (() => void) | null = null;
  name: AnimName | null = null;

  constructor(private el: HTMLElement, private scale: number) {
    this.resize();
  }

  setScale(s: number): void {
    this.scale = s;
    this.resize();
  }

  private resize(): void {
    this.el.style.width = CW * this.scale + "px";
    this.el.style.height = CH * this.scale + "px";
    this.draw();
  }

  set(name: AnimName, opts: { once?: boolean; onend?: () => void } = {}): void {
    if (this.name === name && !opts.once) return;
    this.name = name;
    this.a = ANIM[name];
    this.i = 0;
    this.t = performance.now();
    this.once = !!opts.once;
    this.cb = opts.onend ?? null;
    const url = this.a.strip ? `/sprites/${this.a.strip}.webp` : SHEET.url;
    this.el.style.backgroundImage = `url("${url}")`;
    this.draw();
  }

  private draw(): void {
    const a = this.a;
    if (!a) return;
    const S = this.scale;
    const st = this.el.style;
    if (a.strip) {
      st.backgroundSize = `${a.n * CW * S}px ${CH * S}px`;
      st.backgroundPosition = `${-this.i * CW * S}px 0`;
    } else {
      st.backgroundSize = `${SHEET.w * S}px ${SHEET.h * S}px`;
      st.backgroundPosition = `${-this.i * CW * S}px ${-(a.row ?? 0) * CH * S}px`;
    }
  }

  tick(now: number): void {
    const a = this.a;
    if (!a) return;
    if (now - this.t < a.d[this.i]) return;
    this.t = now;
    if (this.i < a.n - 1) this.i++;
    else if (this.once) {
      const cb = this.cb;
      this.cb = null;
      this.once = false;
      cb?.();
      return;
    } else this.i = 0;
    this.draw();
  }
}
