import { pad } from '../core/Gamepad';
import { tr } from '../story/i18n';

// Touches illustrées (rendues dans Blender : tools/blender/keys.py -> public/ui/keys)
const KEYS = new Set(['e', 'r', 'f', 'm', 'v', 'q', 'a', 'c', 'w', 'z', 's', 'd', '1', '2', '3', 'tab', 'esc', 'shift', 'space']);
// à la manette : le bouton correspondant (A, B, X, Y, gâchettes…) au lieu de la touche du clavier
const PAD: Record<string, [string, string]> = {
  e: ['A', 'pk-a'], space: ['A', 'pk-a'], r: ['B', 'pk-b'], f: ['X', 'pk-x'], tab: ['Y', 'pk-y'],
  q: ['LB', 'pk-sh'], v: ['RB', 'pk-sh'], mouser: ['LT', 'pk-sh'], mousel: ['RT', 'pk-sh'],
  m: ['View', 'pk-sh'], esc: ['Menu', 'pk-sh'], shift: ['L3', 'pk-sh'], c: ['R3', 'pk-sh'],
  '1': ['▲', 'pk-dp'], '2': ['◀', 'pk-dp'], '3': ['▶', 'pk-dp'],
  w: ['L', 'pk-st'], z: ['L', 'pk-st'], a: ['L', 'pk-st'], s: ['L', 'pk-st'], d: ['L', 'pk-st'],
};
export function keyImg(k: string): string {
  const id = k.toLowerCase();
  const file = /^(right ?click|clic droit)$/i.test(k) ? 'mouser' : /^(left ?click|clic gauche)$/i.test(k) ? 'mousel' : KEYS.has(id) ? id : null;
  if (pad.active && file && PAD[file]) { const [t, c] = PAD[file]; return `<span class="padkey ${c}">${t}</span>`; }
  return file ? `<img class="key" src="${import.meta.env.BASE_URL}ui/keys/${file}.png" alt="${k}">` : k;
}
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const K = '(Tab|Space|Esc|Shift|[A-Z1-3])';
// Remplace les touches citées dans un texte (déjà traduit) par leur image
export function keyify(text: string, list = false): string {
  const t = esc(text)
    .replace(new RegExp(`(^|\\s{2,})${K} — `, 'g'), (_m, a, k) => `${a}${keyImg(k)} `)
    .replace(new RegExp(`\\b(Press|press|Hold|hold|Appuie sur|appuie sur|Maintiens|maintiens|Maintenez|maintenez)\\s+${K}(?![\\w’'])`, 'g'), (_m, w, k) => `${w} ${keyImg(k)}`)
  // liste de commandes (« Tab téléphone · M carte… ») : chaque entrée commence par sa touche
  const t2 = list ? t.replace(new RegExp(`(^|·\\s)${K}(?=\\s)`, 'g'), (_m, a, k) => `${a}${keyImg(k)}`) : t;
  return t2.replace(/(Right click|Clic droit|clic droit|right click)/g, (m) => keyImg(m));
}
// Pas de HUD permanent : seulement l'invite d'interaction, les sous-titres,
// l'annonce d'objectif et un voile qui rougit quand le souffle baisse.
export class Hud {
  private prompt: HTMLDivElement;
  private subtitle: HTMLDivElement;
  private toast: HTMLDivElement;
  private veil: HTMLDivElement;
  private tracker: HTMLDivElement;
  private marker: HTMLDivElement;
  private marker2: HTMLDivElement;
  private placename: HTMLDivElement;
  private grab: HTMLDivElement;
  private kaolin: HTMLDivElement;
  private coachEl: HTMLDivElement;
  private dialogEl: HTMLDivElement;
  private hurtEl: HTMLDivElement;
  private cardEl: HTMLDivElement;
  private stanceEl: HTMLDivElement;
  private coachKey = '';
  private placeTimer = 0;
  private subTimer = 0;
  private toastTimer = 0;

  constructor(root: HTMLElement) {
    const el = (cls: string) => {
      const d = document.createElement('div');
      d.className = cls;
      root.appendChild(d);
      return d;
    };
    this.veil = el('veil');
    el('grain');
    this.prompt = el('prompt');
    this.subtitle = el('subtitle');
    this.toast = el('toast');
    this.tracker = el('tracker');
    this.marker = el('marker');
    this.marker2 = el('marker deal');
    this.placename = el('placename');
    this.grab = el('grabbed');
    this.kaolin = el('kaolin');
    this.coachEl = el('coach');
    this.dialogEl = el('dialog');
    this.hurtEl = el('hurt');
    this.cardEl = el('storycard');
    this.stanceEl = el('stance');
  }

  // Objectif en cours, toujours visible en haut à gauche
  setTracker(step: string | null, text = '', keys = ''): void {
    this.tracker.style.opacity = step ? '1' : '0';
    if (step) this.tracker.innerHTML = `<div class="t-step">${tr(step)}</div><div class="t-text">${tr(text)}</div><div class="t-keys">${keyify(tr(keys), true)}</div>`;
  }

  // Repère d'objectif à l'écran (x, y en pixels ; edge = hors champ, collé au bord)
  setMarker(x: number | null, y = 0, label = '', edge = false): void {
    if (x === null) { this.marker.classList.remove('on'); return; }
    this.marker.classList.add('on');
    this.marker.classList.toggle('edge', edge);
    this.marker.style.left = `${x}px`;
    this.marker.style.top = `${y}px`;
    this.marker.innerHTML = `<img src="${import.meta.env.BASE_URL}ui/icon-ember.png" alt="">${tr(label)}`;
  }

  // Second repère, rouge : la direction de Houngbo (brûler la maison du guérisseur)
  setDealMarker(x: number | null, y = 0, label = '', edge = false): void {
    if (x === null) { this.marker2.classList.remove('on'); return; }
    this.marker2.classList.add('on');
    this.marker2.classList.toggle('edge', edge);
    this.marker2.style.left = `${x}px`;
    this.marker2.style.top = `${y}px`;
    this.marker2.innerHTML = `<img src="${import.meta.env.BASE_URL}ui/icon-ember.png" alt="">${tr(label)}`;
  }

  // Nom du lieu quand Happy y arrive
  showPlace(name: string, discovered: boolean): void {
    this.placename.innerHTML = `${discovered ? `<small>${tr('Discovered')}</small>` : ''}${tr(name)}`;
    this.placename.classList.add('on');
    this.placeTimer = 3.2;
  }

  // Charges de kaolin (seulement quand Happy a la calebasse)
  setKaolin(n: number | null): void {
    this.kaolin.style.opacity = n === null ? '0' : '1';
    if (n !== null) this.kaolin.innerHTML = `<span>Kaolin</span>${Array.from({ length: 5 }, (_, i) => `<img class="${i < n ? '' : 'off'}" src="${import.meta.env.BASE_URL}ui/icon-kaolin.png" alt="">`).join('')}${keyImg('Q')}`;
  }

  // Un coup reçu : l'écran se voile de rouge du côté d'où vient le coup (side : -1 gauche, 0 face, 1 droite)
  hurtFlash(side: number): void {
    const h = this.hurtEl;
    h.style.setProperty('--x', `${50 + side * 35}%`);
    h.classList.remove('on');
    void h.offsetWidth;
    h.classList.add('on');
  }

  // Accroupi (C) : un liseré sombre ; caché de ceux qui le cherchent : « Caché »
  setStance(crouch: boolean, hidden: boolean): void {
    this.stanceEl.classList.toggle('on', crouch);
    this.stanceEl.classList.toggle('hidden', crouch && hidden);
    const label = crouch ? tr(hidden ? 'Hidden' : 'Crouching') : '';
    if (this.stanceEl.textContent !== label) this.stanceEl.textContent = label;
  }

  setGrabbed(on: boolean): void {
    this.grab.classList.toggle('on', on);
  }

  setPrompt(text: string | null): void {
    const html = text ? keyify(tr(text)) : '';
    if (this.prompt.innerHTML !== html) this.prompt.innerHTML = html;
    this.prompt.classList.toggle('on', !!text);
  }

  // Aide de premier usage : une grosse touche qui pulse au centre de l'écran (rétroviseur, attaque…)
  coach(key: string | null, text = '', key2?: string, text2 = ''): void {
    const id = key ? `${key}|${text}|${key2 ?? ''}` : '';
    if (id === this.coachKey) return;
    this.coachKey = id;
    this.coachEl.classList.toggle('on', !!key);
    if (key) this.coachEl.innerHTML = `${key2 ? `<div class="cc">${keyImg(key2)}<span>${tr(text2)}</span></div><i></i>` : ''}<div class="cc">${keyImg(key)}<span>${tr(text)}</span></div>`;
  }

  say(text: string, seconds = 5): void {
    this.subtitle.innerHTML = keyify(tr(text));
    this.subtitle.classList.add('on');
    this.subTimer = seconds;
  }

  objective(text: string): void {
    this.toast.innerHTML = `<span>${tr('New objective')}</span>${tr(text)}`;
    this.toast.classList.add('on');
    this.toastTimer = 4.5;
  }

  // danger : 0 (calme) à 1 (souffle presque épuisé)
  setDanger(v: number): void {
    this.veil.style.opacity = String(0.35 + v * 0.65);
    this.veil.style.setProperty('--red', String(v));
  }

  // Dialogue important : une boîte avec le portrait du personnage, qui attend que le joueur appuie sur E
  showDialog(name: string, text: string, portrait: string | null, page: number, pages: number): void {
    const img = portrait ? `<img class="dl-face" src="${import.meta.env.BASE_URL}ui/portraits/${portrait}.jpg" alt="">` : '';
    const dots = pages > 1 ? `<span class="dl-pages">${Array.from({ length: pages }, (_, i) => `<i${i === page ? ' class="on"' : ''}></i>`).join('')}</span>` : '';
    this.dialogEl.innerHTML = `${img}<div class="dl-body"><b>${esc(tr(name))}</b><p>${esc(text)}</p>
      <small class="dl-next">${dots}${keyImg('E')}<span>${tr(page < pages - 1 ? 'Next' : 'Continue')}</span></small></div>`;
    this.dialogEl.classList.add('on');
    this.subtitle.classList.remove('on');
    this.subTimer = 0;
  }

  // Carte illustrée (une page de BD) : bandeau, grande image 16:9, une phrase, un titre ; E pour continuer
  showCard(header: string, title: string, caption: string, img: string): void {
    this.cardEl.innerHTML = `<figure><img src="${img}" alt=""></figure><header>${esc(tr(header))}</header>
      <figcaption>${esc(tr(caption))}</figcaption>
      <footer><h2>${esc(tr(title))}</h2><span class="sc-next">${keyImg('E')}${tr('Continue')}</span></footer>`;
    this.cardEl.classList.add('on');
  }

  hideCard(): void {
    this.cardEl.classList.remove('on');
  }

  hideDialog(): void {
    this.dialogEl.classList.remove('on');
  }

  hideAll(): void {
    this.setDealMarker(null);
    this.setPrompt(null);
    this.setTracker(null);
    this.setMarker(null);
    this.subtitle.classList.remove('on');
    this.toast.classList.remove('on');
  }

  update(dt: number): void {
    if (this.placeTimer > 0 && (this.placeTimer -= dt) <= 0) this.placename.classList.remove('on');
    if (this.subTimer > 0 && (this.subTimer -= dt) <= 0) this.subtitle.classList.remove('on');
    if (this.toastTimer > 0 && (this.toastTimer -= dt) <= 0) this.toast.classList.remove('on');
  }
}
