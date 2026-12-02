// Manette (Xbox, PlayStation, ou toute manette « standard » reconnue par le navigateur).
// Elle ne remplace rien : elle simule les touches et la souris que le jeu sait déjà lire.
//
//   Stick gauche : se déplacer (ZQSD/WASD)      Stick droit : regarder
//   A / Croix    : interagir, parler, continuer  B / Rond    : choix « R », retour dans les menus
//   X / Carré    : torche (F)                   Y / Triangle : téléphone (Tab)
//   LT / L2      : rétroviseur (clic droit)     RT / R2     : frapper (clic gauche)
//   LB / L1      : kaolin (Q)                   RB / R1     : appareil photo (V)
//   L3           : courir (Maj)                 R3          : s'accroupir (C)
//   Croix dir.   : flèches (QTE) et armes 1, 2, 3   View / Share : carte (M)   Menu / Options : pause
//
// Dans les écrans « souris » (menu, téléphone, pause, fin), la croix et le stick gauche déplacent
// un cadre de sélection d'un bouton à l'autre, A clique, B revient en arrière.

/** vrai tant que le joueur joue à la manette (les touches affichées deviennent celles de la manette) */
export const pad = { active: false };

export interface PadContext {
  ui: boolean;            // un écran à boutons est ouvert : la manette navigue
  back(): void;           // B dans un écran à boutons
  start(): void;          // Menu / Options
}

interface Sink {
  key(code: string, down: boolean): void;
  look(dx: number, dy: number): void;
  setRight(down: boolean): void;
  click(): void;
}

// boutons « standard » → touches simulées (en jeu)
const BUTTONS: Record<number, string[]> = {
  0: ['KeyE', 'Space'],
  1: ['KeyR'],
  2: ['KeyF'],
  3: ['Tab'],
  4: ['KeyQ'],
  5: ['KeyV'],
  8: ['KeyM'],
  10: ['ShiftLeft'],
  11: ['KeyC'],
  12: ['ArrowUp', 'Digit1'],
  13: ['ArrowDown'],
  14: ['ArrowLeft', 'Digit2'],
  15: ['ArrowRight', 'Digit3'],
};

const CLICKABLE = 'button:not([disabled]), [data-go], [data-big], [data-photo], [data-thread], [data-sound], [data-act], [data-q], [data-lang], input[type=range], .ph-toggle, .ph-home, .restart-veil, .pv-close';

export class GamepadReader {
  private prev: boolean[] = [];
  private held = new Set<string>();     // touches simulées actuellement enfoncées
  private stickDir = '';                // direction du stick gauche dans les menus (pour un pas à la fois)
  private repeatT = 0;
  private focus: HTMLElement | null = null;
  private wasUi = false;

  constructor(private sink: Sink) {
    // dès qu'on touche au clavier ou à la souris, les touches affichées redeviennent celles du clavier
    const off = (e: Event) => { if (e.isTrusted) this.leave(); };
    addEventListener('keydown', off);
    addEventListener('mousedown', off);
    addEventListener('mousemove', (e) => { if (e.isTrusted && Math.abs(e.movementX) + Math.abs(e.movementY) > 6) this.leave(); });
  }

  private leave(): void {
    if (!pad.active) return;
    pad.active = false;
    this.setFocus(null);
  }

  private get gp(): Gamepad | null {
    const list = navigator.getGamepads?.() ?? [];
    for (const g of list) if (g && g.connected) return g;
    return null;
  }

  poll(dt: number, ctx: PadContext): void {
    const g = this.gp;
    if (!g) { this.releaseAll(); return; }
    const b = g.buttons.map((x) => x.pressed || x.value > 0.5);
    const ax = (i: number) => g.axes[i] ?? 0;
    const lx = ax(0), ly = ax(1), rx = ax(2), ry = ax(3);
    const lt = g.buttons[6]?.value ?? 0, rt = g.buttons[7]?.value ?? 0;
    const used = b.some(Boolean) || Math.hypot(lx, ly) > 0.35 || Math.hypot(rx, ry) > 0.35;
    if (used && !pad.active) pad.active = true;
    if (!pad.active) { this.prev = b; return; }

    const edge = (i: number) => b[i] && !this.prev[i];

    // Menu / Options : pause (ou reprise)
    if (edge(9)) ctx.start();

    if (ctx.ui) {
      // ---- navigation dans les écrans à boutons
      if (!this.wasUi) { this.releaseAll(); this.setFocus(null); }
      let dir = edge(12) ? 'up' : edge(13) ? 'down' : edge(14) ? 'left' : edge(15) ? 'right' : '';
      const sd = Math.hypot(lx, ly) > 0.6 ? (Math.abs(lx) > Math.abs(ly) ? (lx > 0 ? 'right' : 'left') : (ly > 0 ? 'down' : 'up')) : '';
      this.repeatT -= dt;
      if (sd && (sd !== this.stickDir || this.repeatT <= 0)) { dir = sd; this.repeatT = sd !== this.stickDir ? 0.35 : 0.14; }
      this.stickDir = sd;
      if (dir) this.move(dir);
      if (edge(0)) this.activate();
      if (edge(1)) ctx.back();
      if (edge(3)) this.tap('Tab');       // fermer le téléphone
      // le stick droit fait défiler la page sous le cadre
      if (Math.abs(ry) > 0.25) this.scroll(ry * 900 * dt);
      this.wasUi = true;
      this.prev = b;
      this.keepFocusVisible();
      return;
    }
    if (this.wasUi) { this.setFocus(null); this.wasUi = false; }

    // ---- en jeu
    for (const [i, codes] of Object.entries(BUTTONS)) {
      const k = Number(i);
      if (b[k] !== !!this.prev[k]) for (const c of codes) this.hold(c, b[k]);
    }
    // stick gauche → ZQSD (avec un peu d'hystérésis)
    const T = 0.38;
    this.hold('KeyW', ly < -T);
    this.hold('KeyS', ly > T);
    this.hold('KeyA', lx < -T);
    this.hold('KeyD', lx > T);
    // stick droit → regard (courbe douce : précis au centre, rapide au bord)
    const dz = 0.14;
    const curve = (v: number) => { const a = Math.abs(v); return a < dz ? 0 : Math.sign(v) * Math.pow((a - dz) / (1 - dz), 1.7); };
    const speed = 1350; // en « pixels de souris » par seconde (≈ 3 rad/s à fond)
    this.sink.look(curve(rx) * speed * dt, curve(ry) * speed * 0.7 * dt);
    // gâchettes
    this.sink.setRight(lt > 0.35);
    if (rt > 0.5 && !this.prev[7]) this.sink.click();
    b[7] = rt > 0.5;
    this.prev = b;
  }

  private hold(code: string, down: boolean): void {
    if (down === this.held.has(code)) return;
    if (down) this.held.add(code); else this.held.delete(code);
    this.sink.key(code, down);
  }

  private tap(code: string): void {
    this.sink.key(code, true);
    this.sink.key(code, false);
  }

  private releaseAll(): void {
    for (const c of [...this.held]) this.hold(c, false);
    this.sink.setRight(false);
  }

  // ---------------------------------------------------------------- cadre de sélection
  private candidates(): HTMLElement[] {
    const out: HTMLElement[] = [];
    document.querySelectorAll<HTMLElement>(CLICKABLE).forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return;
      const x = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), y = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2));
      const hit = document.elementFromPoint(x, y);
      if (!hit || !(hit === el || el.contains(hit) || hit.contains(el))) return; // caché sous autre chose, ou invisible
      if (getComputedStyle(el).visibility === 'hidden') return;
      out.push(el);
    });
    return out;
  }

  private setFocus(el: HTMLElement | null): void {
    this.focus?.classList.remove('pad-focus');
    this.focus = el;
    el?.classList.add('pad-focus');
  }

  private keepFocusVisible(): void {
    if (this.focus && this.candidates().includes(this.focus)) return;
    const list = this.candidates();
    this.setFocus(list.find((e) => e.dataset.padFirst !== undefined) ?? list[0] ?? null);
  }

  private move(dir: string): void {
    const list = this.candidates();
    if (!list.length) return;
    const cur = this.focus && list.includes(this.focus) ? this.focus : null;
    if (!cur) { this.setFocus(list.find((e) => e.dataset.padFirst !== undefined) ?? list[0]); return; }
    // un curseur (réglage) : gauche / droite changent sa valeur
    if (cur instanceof HTMLInputElement && cur.type === 'range' && (dir === 'left' || dir === 'right')) {
      const step = Number(cur.step) || (Number(cur.max) - Number(cur.min)) / 20;
      cur.value = String(Number(cur.value) + (dir === 'right' ? step : -step));
      cur.dispatchEvent(new Event('input', { bubbles: true }));
      cur.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    const c = cur.getBoundingClientRect();
    const cx = c.left + c.width / 2, cy = c.top + c.height / 2;
    let best: HTMLElement | null = null, bestScore = Infinity;
    for (const el of list) {
      if (el === cur) continue;
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const dx = x - cx, dy = y - cy;
      const along = dir === 'right' ? dx : dir === 'left' ? -dx : dir === 'down' ? dy : -dy;
      const across = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
      if (along <= 4) continue;
      const score = along + across * 2.2;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) {
      this.setFocus(best);
      best.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  }

  private activate(): void {
    this.keepFocusVisible();
    const el = this.focus;
    if (!el) { this.tap('Space'); return; }
    el.click();
  }

  private scroll(dy: number): void {
    let el: HTMLElement | null = this.focus;
    while (el && el.scrollHeight <= el.clientHeight + 2) el = el.parentElement;
    el?.scrollBy?.(0, dy);
  }
}
