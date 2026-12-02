import { GamepadReader, type PadContext } from './Gamepad';

// Clavier + souris (et la manette, qui simule les deux : voir Gamepad.ts). On lit e.code (position physique de la touche) :
// ZQSD en AZERTY et WASD en QWERTY donnent les mêmes codes (KeyW, KeyA, KeyS, KeyD).
export class Input {
  private keys = new Set<string>();
  private pressed = new Set<string>();
  mouseDX = 0;
  mouseDY = 0;
  rightDown = false;
  leftClicked = false;
  private padRight = false;
  private padReader: GamepadReader;

  constructor(private lockTarget: HTMLElement) {
    this.padReader = new GamepadReader({
      key: (code, down) => dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, bubbles: true })),
      look: (dx, dy) => { this.mouseDX += dx; this.mouseDY += dy; },
      setRight: (down) => { if (down !== this.padRight) { this.padRight = down; this.rightDown = down; } },
      click: () => { this.leftClicked = true; },
    });
    addEventListener('keydown', (e) => {
      if (e.code === 'Tab' || e.code === 'Space') e.preventDefault();
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === this.lockTarget) {
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
      }
    });
    addEventListener('mousedown', (e) => {
      if (e.button === 2) this.rightDown = true;
      if (e.button === 0) this.leftClicked = true;
    });
    addEventListener('mouseup', (e) => {
      if (e.button === 2) this.rightDown = false;
    });
    addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('blur', () => {
      this.keys.clear();
      this.rightDown = false;
    });
  }

  /** à appeler au début de chaque image : lit la manette */
  pollPad(dt: number, ctx: PadContext): void {
    this.padReader.poll(dt, ctx);
  }

  down(code: string): boolean {
    return this.keys.has(code);
  }

  wasPressed(code: string): boolean {
    return this.pressed.has(code);
  }

  endFrame(): void {
    this.pressed.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.leftClicked = false;
  }
}
