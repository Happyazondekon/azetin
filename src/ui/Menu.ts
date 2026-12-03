import { keyImg } from './Hud';
import { tr, lang, setLang, onLang } from '../story/i18n';
import { ENDINGS, endingsSeen } from './Endings';

// Menu principal : entrées gravées comme les noms de la stèle, braise orange au survol.
// Le décor 3D derrière (4×4 en panne devant le panneau) est rendu par Game.
export interface MenuActions {
  onNew(): void;
  onContinue(): void;
  onCredits(): void;
}

const endingsPanel = () => {
  const seen = endingsSeen();
  return `<h3>${tr('Endings')}</h3><ul class="endings">${ENDINGS.map((e) => seen.includes(e.id) ? `<li>${e.num} · ${tr(e.title)}</li>` : `<li class="locked">${e.num} · ???<small>${tr(e.hint)}</small></li>`).join('')}</ul>
    <p class="hint">${seen.length}/4</p>`;
};

const PANELS: Record<string, string> = {
  get settings() {
    return `<h3>${tr('Settings')}</h3><p class="menu-lang">${tr('Subtitles & interface')}
      <span class="ph-seg"><button data-lang="en" class="${lang() === 'en' ? 'on' : ''}">English</button><button data-lang="fr" class="${lang() === 'fr' ? 'on' : ''}">Français</button></span></p>
      <p class="hint">${tr('Voices stay in English.')} ${tr('Open your phone (Tab) during the game to change the other settings.')}</p>`;
  },
  credits: `<h3>Credits</h3><p>A game by <b>Happy Azondekon</b> · HeyHappy Studio</p>
    <p>Made for OpenGame Game Jam #1 · Voices, sound and music: ElevenLabs</p>
    <p class="small">3D models: HeyHappy Studio (Blender). Generator by KolosStudios (CC BY 3.0, poly.pizza) ·
    #2 Plastic Canister by hoxsvl (CC BY 4.0, Sketchfab) · Piroga by Alex Martire (CC BY 4.0, Sketchfab) ·
    Barrel, Gas Tank by Quaternius (CC0) · Characters: Quaternius Universal Base Characters and animations (CC0), MakeHuman hair (CC0), clothes by HeyHappy Studio · Textures: Poly Haven (CC0) · Night recordings: Freesound (CC0) — lareunce1, Daphne_in_Wonderland, felix.blume, Traviow, NickTayloe, squarfington · three.js (MIT)</p>
    <p class="hint">Azé-tin and its people are fictional.</p>`,
};

export class Menu {
  private root: HTMLDivElement;
  private panel: HTMLDivElement;
  private continueBtn: HTMLButtonElement;

  constructor(parent: HTMLElement, actions: MenuActions, hasSave: boolean) {
    this.root = document.createElement('div');
    this.root.id = 'menu';
    this.root.innerHTML = `
      <div class="m-col">
        <h1 class="m-title">Azetin</h1>
        <p class="m-sub">The Last Healer</p>
        <p class="m-hook" data-t="Survive until dawn.">Survive until dawn.</p>
        <div class="m-ends"></div>
        <p class="menu-loading"></p>
        <nav>
          <button class="m-main" data-a="new"><span data-t="New game">New game</span><kbd data-t="Enter">Enter</kbd></button>
          <button class="m-alt" data-a="continue"><span data-t="Continue">Continue</span></button>
          <span class="m-links">
            <button data-a="settings"><span data-t="Settings">Settings</span></button>
            <button data-a="credits"><span data-t="Credits">Credits</span></button>
          </span>
        </nav>
        <div class="m-foot">
          <p class="m-langs"><button data-lang="en">English</button> · <button data-lang="fr">Français</button><span class="m-studio">HeyHappy Studio</span></p>
        </div>
      </div>
      <div class="menu-panel"></div>`;
    parent.appendChild(this.root);
    this.panel = this.root.querySelector('.menu-panel')!;
    this.continueBtn = this.root.querySelector('[data-a="continue"]')!;
    this.setSave(hasSave);
    const relabel = () => {
      this.root.querySelectorAll<HTMLElement>('[data-t]').forEach((el) => { el.textContent = tr(el.dataset.t!); });
      this.root.querySelectorAll<HTMLElement>('.m-langs [data-lang]').forEach((b) => b.classList.toggle('on', b.dataset.lang === lang()));
      this.renderEndings();
      this.padShown = false; // le raccourci « A » sera remis à la prochaine image
    };
    relabel();
    onLang(relabel);
    this.root.querySelectorAll<HTMLElement>('.m-langs [data-lang]').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang as 'en' | 'fr')));

    this.root.querySelectorAll<HTMLButtonElement>('nav button').forEach((b) => {
      b.addEventListener('click', () => {
        const a = b.dataset.a!;
        if (a === 'new') actions.onNew();
        else if (a === 'continue') actions.onContinue();
        else if (a === 'credits') { this.panel.classList.remove('on'); actions.onCredits(); }
        else this.showPanel(a);
      });
    });
    // Entrée : reprendre la partie s'il y en a une, sinon en commencer une
    addEventListener('keydown', (e) => {
      if (e.code !== 'Enter' || this.root.classList.contains('hidden')) return;
      const btn = !this.continueBtn.disabled ? this.continueBtn : this.root.querySelector<HTMLButtonElement>('[data-a="new"]')!;
      if (!btn.disabled) btn.click();
    });
  }

  // Les quatre fins, comme des cartes : celles qu'on a vues, et les autres (un indice)
  private renderEndings(): void {
    const seen = endingsSeen();
    this.root.querySelector('.m-ends')!.innerHTML = ENDINGS.map((e) => seen.includes(e.id)
      ? `<div class="m-end on"><small>${tr('Ending')} ${e.num}</small><b>${tr(e.title)}</b></div>`
      : `<div class="m-end"><small>${tr('Ending')} ${e.num}</small><b>? ? ?</b></div>`).join('');
  }

  // Pendant le chargement : « Searching for network… » et les boutons de partie désactivés
  setLoading(text: string | null): void {
    const el = this.root.querySelector<HTMLParagraphElement>('.menu-loading')!;
    el.textContent = text ? tr(text) : '';
    el.style.display = text ? 'block' : 'none';
    this.root.querySelector<HTMLButtonElement>('[data-a="new"]')!.disabled = !!text;
    if (text) this.continueBtn.disabled = true;
    else this.setSave(this.hasSaveNow);
  }

  private hasSaveNow = false;

  setSave(has: boolean): void {
    this.hasSaveNow = has;
    this.continueBtn.disabled = !has;
    // à la manette, le cadre de sélection part de « Continuer » s'il y a une partie, sinon de « Nouvelle partie »
    if (has) this.continueBtn.dataset.padFirst = ''; else delete this.continueBtn.dataset.padFirst;
  }

  /** à la manette, le raccourci du bouton principal devient « A » */
  private padShown = false;
  padHint(on: boolean): void {
    if (on === this.padShown) return;
    this.padShown = on;
    const k = this.root.querySelector<HTMLElement>('.m-main kbd');
    if (k) k.innerHTML = on ? keyImg('E') : tr('Enter');
  }

  /** B à la manette : referme le panneau ouvert (réglages, crédits…) */
  closePanel(): void {
    this.panel.classList.remove('on');
  }

  private showPanel(name: string): void {
    const html = name === 'endings' ? endingsPanel() : PANELS[name] ?? '';
    const same = this.panel.dataset.name === name && this.panel.classList.contains('on');
    this.panel.innerHTML = html;
    this.panel.dataset.name = name;
    this.panel.classList.toggle('on', !same);
    this.panel.querySelectorAll<HTMLElement>('[data-lang]').forEach((b) => b.addEventListener('click', () => {
      setLang(b.dataset.lang as 'en' | 'fr');
      this.panel.classList.remove('on');
      this.showPanel(name);
    }));
  }

  show(hasSave: boolean): void {
    this.setSave(hasSave);
    this.renderEndings();
    this.panel.classList.remove('on');
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}
