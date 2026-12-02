import * as THREE from 'three';
import { buildPerson, randomLook, type Person } from '../world/People';
import type { Models } from '../world/Assets';

// Les Brûlés : des Azévi qui ont l'air de villageois ordinaires (dans le rétroviseur, ils brûlent).
// Ils ne meurent pas : un coup les fait reculer, le troisième les jette à terre et ils retombent en cendres
// (le kaolin, lui, les fait fuir). Accroupi (C) derrière un obstacle, Happy peut leur échapper.

export type EnemyState = 'stalk' | 'chase' | 'search' | 'windup' | 'grab' | 'stagger' | 'down' | 'flee' | 'gone';

export interface Enemy {
  person: Person;
  pos: THREE.Vector3;
  state: EnemyState;
  hits: number;
  timer: number;
  cooldown: number;
  fromOwl: boolean;
  kb: THREE.Vector3;       // recul en cours (m/s), amorti
  lastSeen: THREE.Vector3; // où il a vu Happy pour la dernière fois
  lost: number;            // depuis combien de temps il ne le voit plus (s)
  heat: number;            // 0..1 : il s'embrase pendant l'élan (lisible avant le coup)
  stare: number;           // depuis combien de temps Happy le tient dans le rétroviseur (s)
}

export interface EnemyEvents {
  onWindup(e: Enemy): void;              // il prend son élan (grognement, il s'embrase)
  onHitPlayer(damage: number, e: Enemy): void;
  onGrab(e: Enemy): void;                // il attrape Happy : QTE
  onLost?(e: Enemy): void;               // Happy s'est caché : il ne le voit plus
  onSpotted?(e: Enemy): void;            // il l'a retrouvé
  onCrumble?(e: Enemy): void;            // à terre, il retombe en cendres
  onGone?(e: Enemy): void;               // il a quitté la scène (cendres ou fuite)
  onBanish?(e: Enemy): void;             // vu dans le rétroviseur trop longtemps : il se défait
}

export interface PlayerSense {
  pos: THREE.Vector3;
  crouching: boolean;
  moving: boolean;
}

// distances (m) : jamais dans la caméra du joueur, jamais les uns dans les autres
const PERSONAL = 1.2;   // un Brûlé ne vient pas plus près de Happy
const GRAB_GAP = 0.95;  // pendant une prise, il est tout contre lui, mais pas dedans
const CROWD = 0.8;      // entre deux Brûlés

export class Enemies {
  list: Enemy[] = [];
  private n = 0;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();

  constructor(
    private scene: THREE.Scene,
    private models: Models,
    private colliders: THREE.Box3[],
    private events: EnemyEvents,
  ) {}

  private make(person: Person, pos: THREE.Vector3, state: EnemyState, fromOwl: boolean): Enemy {
    return { person, pos, state, hits: 0, timer: 0, cooldown: 0, fromOwl, kb: new THREE.Vector3(), lastSeen: pos.clone(), lost: 0, heat: 0, stare: 0 };
  }

  spawn(at: THREE.Vector3, fromOwl: boolean, state: EnemyState = 'chase'): Enemy | null {
    // chaque Brûlé est un ancien habitant différent (tenue, coiffure, chaussures, visage)
    const { elder: _e, ...look } = randomLook(`burnt${this.n}`, this.n % 2 ? 'f' : 'm');
    const person = buildPerson(this.models, { ...look, id: `burnt${this.n++}`, azevi: true });
    if (!person) return null;
    const pos = at.clone();
    pos.y = 0;
    this.pushOut(pos, 0.35);
    person.root.position.copy(pos);
    this.scene.add(person.root);
    const e = this.make(person, pos, state, fromOwl);
    person.play(state === 'chase' ? 'Sprint_Loop' : 'Walk_Loop');
    this.list.push(e);
    return e;
  }

  // Un villageois immobile frappé se réveille : il devient un Brûlé
  adopt(person: Person, fromOwl = false): Enemy {
    const pos = person.root.position.clone();
    const e = this.make(person, pos, 'stagger', fromOwl);
    e.timer = 0.8;
    e.cooldown = 0.5;
    person.def.slow = 1;
    person.play('Hit_Chest', 0.1, true);
    this.list.push(e);
    return e;
  }

  // Fin de la prise : dégagé (il est repoussé) ou pas (il frappe fort)
  releaseGrab(e: Enemy, freed: boolean, from?: THREE.Vector3): void {
    if (freed) {
      e.state = 'stagger';
      e.timer = 1.2;
      e.hits += 1;
      e.person.play('Hit_Chest', 0.1, true);
      if (from) e.kb.copy(e.pos).sub(from).setY(0).normalize().multiplyScalar(6);
    } else {
      this.events.onHitPlayer(28, e);
      e.state = 'stagger';
      e.timer = 0.6;
    }
    e.cooldown = 1.6;
  }

  // Le rétroviseur montre ce qu'il est vraiment : tenu dans le reflet, il se fige ; au bout de
  // BANISH secondes, il se défait en cendres et n'attaque plus.
  static readonly BANISH = 2.2;
  mirrorGaze(dt: number, inView: (e: Enemy) => boolean): void {
    for (const e of this.list) {
      if (e.state === 'gone' || e.state === 'down' || e.state === 'flee' || e.state === 'grab') { e.stare = 0; continue; }
      if (inView(e)) e.stare += dt;
      else e.stare = Math.max(0, e.stare - dt * 2);
      if (e.stare >= Enemies.BANISH) {
        e.stare = 0;
        e.hits = 3;
        e.heat = 0;
        e.kb.set(0, 0, 0);
        e.state = 'down';
        e.timer = 1.2;
        e.person.play('Death01', 0.1, true);
        this.events.onBanish?.(e);
      }
    }
  }

  // Coup de Happy : touche les Brûlés devant lui, à portée.
  // Renvoie les touchés : point d'impact, direction, et si c'était le coup qui le met à terre.
  strike(from: THREE.Vector3, dir: THREE.Vector3, range: number, power: number): { at: THREE.Vector3; dir: THREE.Vector3; final: boolean; e: Enemy }[] {
    const touched: { at: THREE.Vector3; dir: THREE.Vector3; final: boolean; e: Enemy }[] = [];
    for (const e of this.list) {
      if (e.state === 'gone' || e.state === 'flee' || e.state === 'down' || e.state === 'grab') continue;
      const d = this.tmp.copy(e.pos).sub(from);
      d.y = 0;
      const dist = d.length();
      // portée généreuse : il est tenu à 1,2 m, la clé porte à 2,1 m
      if (dist > range + 0.45 || dist < 0.01) continue;
      if ((d.x * dir.x + d.z * dir.z) / dist < 0.3) continue;
      const push = d.clone().normalize();
      e.hits += power;
      const final = e.hits >= 3;
      touched.push({ at: e.pos.clone().setY(1.35), dir: push.clone(), final, e });
      e.heat = 0; // le coup éteint son élan
      if (final) {
        // le coup de grâce : il est projeté, tombe, puis retombe en cendres
        e.kb.copy(push).multiplyScalar(9);
        e.state = 'down';
        e.timer = 1.7;
        e.person.play('Death01', 0.05, true);
      } else {
        e.kb.copy(push).multiplyScalar(4.2 + 2.2 * power);
        e.state = 'stagger';
        e.timer = 0.75 + 0.3 * power;
        e.cooldown = Math.max(e.cooldown, 0.9);
        e.person.play('Hit_Chest', 0.05, true);
      }
    }
    return touched;
  }

  // Kaolin : les Brûlés pris dans le nuage se souviennent qu'ils sont morts et fuient longtemps
  repel(from: THREE.Vector3, dir: THREE.Vector3, range: number, seconds: number): number {
    let n = 0;
    for (const e of this.list) {
      if (e.state === 'gone' || e.state === 'down') continue;
      const d = e.pos.clone().sub(from);
      d.y = 0;
      const dist = d.length();
      if (dist > range) continue;
      if (dist > 1.2 && d.normalize().dot(dir) < 0.35) continue;
      if (e.state === 'grab') this.releaseGrab(e, true, from);
      e.state = 'flee';
      e.timer = seconds;
      e.heat = 0;
      e.person.play('Walk_Loop');
      n++;
    }
    return n;
  }

  scatter(): void {
    for (const e of this.list) if (e.state !== 'gone' && e.state !== 'down') { e.state = 'flee'; e.timer = 6; e.heat = 0; e.person.play('Walk_Loop'); }
  }

  near(p: THREE.Vector3, r: number): number {
    return this.list.filter((e) => e.state !== 'gone' && e.state !== 'flee' && e.state !== 'down' && e.pos.distanceTo(p) < r).length;
  }

  grabbing(): Enemy | null {
    return this.list.find((e) => e.state === 'grab') ?? null;
  }

  /** Happy est-il caché de tous ceux qui le cherchent ? (pour l'indicateur à l'écran) */
  hiddenFromAll(): boolean {
    const hunters = this.list.filter((e) => e.state === 'chase' || e.state === 'search' || e.state === 'stalk');
    return hunters.length > 0 && hunters.every((e) => e.state === 'search' || e.lost > 0.2);
  }

  /** Points à éviter pour le joueur (il ne traverse pas les Brûlés) */
  bodies(): THREE.Vector3[] {
    return this.list.filter((e) => e.state !== 'gone' && e.state !== 'down').map((e) => e.pos);
  }

  // Voit-il Happy ? Debout, oui (sauf très loin). Accroupi : seulement de près, et jamais à travers un obstacle.
  private sees(e: Enemy, p: PlayerSense, dist: number): boolean {
    if (dist < 2.2) return true; // trop près pour se cacher
    if (!p.crouching) return dist < 30;
    if (this.blocked(e.pos, p.pos)) return false;
    return dist < (p.moving ? 6 : 4.5);
  }

  // Un mur, une case, un véhicule entre eux ? (segment contre les boîtes de collision, sur le plan XZ)
  private blocked(a: THREE.Vector3, b: THREE.Vector3): boolean {
    return this.blockAt(a, b) >= 0;
  }

  // Fraction du segment a→b où il entre dans un obstacle (-1 : rien entre eux)
  private blockAt(a: THREE.Vector3, b: THREE.Vector3): number {
    const dx = b.x - a.x, dz = b.z - a.z;
    let first = -1;
    for (const box of this.colliders) {
      if (box.max.y < 0.9) continue; // un obstacle bas ne cache pas
      let t0 = 0, t1 = 1;
      const clip = (p: number, q: number): boolean => {
        if (Math.abs(p) < 1e-9) return q >= 0;
        const r = q / p;
        if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
        else { if (r < t0) return false; if (r < t1) t1 = r; }
        return true;
      };
      if (clip(-dx, a.x - box.min.x) && clip(dx, box.max.x - a.x) && clip(-dz, a.z - box.min.z) && clip(dz, box.max.z - a.z) && t0 < t1) {
        if (first < 0 || t0 < first) first = t0;
      }
    }
    return first;
  }

  update(dt: number, p: PlayerSense, refuge: boolean): void {
    this.dt = dt;
    const player = p.pos;
    for (const e of this.list) {
      e.person.update(dt);
      e.cooldown = Math.max(0, e.cooldown - dt);
      const to = this.tmp.copy(player).sub(e.pos);
      to.y = 0;
      const dist = to.length();
      if (refuge && e.state !== 'flee' && e.state !== 'gone' && e.state !== 'grab' && e.state !== 'down') {
        e.state = 'flee';
        e.timer = 5;
        e.heat = 0;
        e.person.play('Walk_Loop');
      }
      // ce qu'il voit (pour la poursuite et la cachette)
      const hunting = e.state === 'chase' || e.state === 'stalk' || e.state === 'search';
      const sees = hunting ? this.sees(e, p, dist) : true;
      if (hunting && sees) { e.lastSeen.copy(player); e.lost = 0; }
      else if (hunting) {
        if (e.lost === 0) {
          // il l'a vu disparaître derrière l'obstacle : il retiendra l'endroit, devant l'obstacle, pas derrière
          const t = this.blockAt(e.pos, player);
          if (t >= 0) e.lastSeen.copy(e.pos).lerp(player, Math.max(0, t - 0.06));
        }
        e.lost += dt;
      }
      e.heat = e.state === 'windup' ? Math.min(1, e.heat + dt * 2.2) : Math.max(0, e.heat - dt * 3);
      // tenu dans le rétroviseur : il se fige, tremble, et ne peut plus frapper
      if (e.stare > 0.2 && e.state !== 'down' && e.state !== 'gone' && e.state !== 'grab' && e.state !== 'flee') {
        if (e.state === 'windup') { e.state = 'chase'; e.person.play('Sprint_Loop'); }
        e.heat = 0;
        e.cooldown = Math.max(e.cooldown, 0.6);
        const k = Math.min(1, e.stare / Enemies.BANISH);
        e.person.root.position.set(e.pos.x + (Math.random() - 0.5) * 0.06 * k, 0, e.pos.z + (Math.random() - 0.5) * 0.06 * k);
        e.person.root.visible = Math.random() > k * 0.35; // il « saute », comme une image qui se défait
        continue;
      }
      if (!e.person.root.visible && !e.person.root.userData.vanished) e.person.root.visible = true;

      switch (e.state) {
        case 'stalk':
          this.move(e, to, 1.25);
          if (dist < 9 && sees) { e.state = 'chase'; e.person.play('Sprint_Loop'); }
          break;
        case 'chase': {
          if (e.lost > 0.8) {
            // il l'a perdu de vue : il va voir là où il l'a vu, puis cherche
            e.state = 'search';
            e.timer = 6;
            e.person.play('Walk_Loop');
            this.events.onLost?.(e);
            break;
          }
          // pas plus de deux à la fois sur Happy : les autres tournent autour, à distance
          const busy = this.list.filter((x) => x !== e && (x.state === 'windup' || x.state === 'grab')).length >= 2;
          if (busy && dist < 3) { this.move(e, this.tmp2.set(-to.z, 0, to.x), 1.4); break; }
          // il court vers Happy… ou vers l'endroit où il l'a perdu de vue
          if (e.lost > 0) this.move(e, this.tmp2.copy(e.lastSeen).sub(e.pos).setY(0), 3.2);
          else if (dist > PERSONAL + 0.05) this.move(e, to, 3.5);
          else this.face(e, to);
          if (dist < 1.9 && e.cooldown <= 0 && e.lost === 0) {
            // élan : il s'embrase, lève les bras, on l'entend — le joueur a le temps de reculer ou de frapper
            e.state = 'windup';
            e.timer = 0.7;
            e.person.play('Interact', 0.08, true);
            this.events.onWindup(e);
          }
          break;
        }
        case 'search': {
          const there = this.tmp2.copy(e.lastSeen).sub(e.pos).setY(0);
          if (there.length() > 0.6) this.move(e, there, 1.6);
          else { e.person.root.rotation.y += dt * 1.4; if (e.person.root.userData.anim !== 'idle') { e.person.play('Idle_Loop', 0.4); e.person.root.userData.anim = 'idle'; } }
          if (sees && dist < 12) {
            e.state = 'chase';
            e.lost = 0;
            e.person.root.userData.anim = '';
            e.person.play('Sprint_Loop');
            this.events.onSpotted?.(e);
            break;
          }
          e.timer -= dt;
          if (e.timer <= 0) { e.state = 'flee'; e.timer = 6; e.person.root.userData.anim = ''; e.person.play('Walk_Loop'); }
          break;
        }
        case 'windup':
          this.face(e, to);
          if (dist > PERSONAL + 0.1) this.move(e, to, 2.4); // il se jette sur Happy, sans entrer dans sa caméra
          e.timer -= dt;
          if (e.timer <= 0) {
            e.cooldown = 1.5;
            if (dist < 2.0) {
              if (Math.random() < 0.22 && !this.list.some((x) => x.state === 'grab')) { e.state = 'grab'; e.timer = 2.2; this.events.onGrab(e); break; }
              this.events.onHitPlayer(16, e);
            }
            e.state = 'chase';
            e.person.play('Sprint_Loop');
          }
          break;
        case 'grab':
          // tout contre Happy pendant la prise (le jeu décide de la fin)
          this.face(e, to);
          if (dist > GRAB_GAP + 0.05) this.move(e, to, 3);
          break;
        case 'stagger':
          e.timer -= dt;
          if (e.timer <= 0) {
            if (e.hits >= 3) { e.state = 'flee'; e.timer = 7; e.person.play('Walk_Loop'); }
            else { e.state = 'chase'; e.lost = 0; e.person.play('Sprint_Loop'); }
          }
          break;
        case 'down':
          // à terre ; puis il s'enfonce et retombe en cendres
          e.timer -= dt;
          if (e.timer < 0.7) e.person.root.position.y = -(0.7 - e.timer) * 0.5;
          if (e.timer <= 0.7 && !e.person.root.userData.crumbled) { e.person.root.userData.crumbled = true; this.events.onCrumble?.(e); }
          if (e.timer <= 0) e.state = 'gone';
          break;
        case 'flee':
          this.move(e, to.negate(), 1.6);
          e.timer -= dt;
          if (e.timer <= 0) e.state = 'gone';
          break;
      }

      // recul physique : il glisse en arrière, freiné, et ne traverse pas les murs
      if (e.kb.lengthSq() > 1e-4) {
        e.pos.addScaledVector(e.kb, dt);
        e.kb.multiplyScalar(Math.exp(-7 * dt));
        this.pushOut(e.pos, 0.35);
      }
      // jamais dans la caméra de Happy
      if (e.state !== 'down' && e.state !== 'gone') {
        const min = e.state === 'grab' ? GRAB_GAP : PERSONAL;
        const d = this.tmp2.copy(e.pos).sub(player).setY(0);
        const l = d.length();
        if (l < min) {
          if (l < 1e-4) d.set(Math.sin(e.person.root.rotation.y + Math.PI), 0, Math.cos(e.person.root.rotation.y + Math.PI));
          else d.multiplyScalar(1 / l);
          e.pos.set(player.x + d.x * min, 0, player.z + d.z * min);
          this.pushOut(e.pos, 0.35);
        }
      }
    }
    // jamais les uns dans les autres
    for (let i = 0; i < this.list.length; i++) {
      for (let j = i + 1; j < this.list.length; j++) {
        const a = this.list[i], b = this.list[j];
        if (a.state === 'down' || b.state === 'down') continue;
        const d = this.tmp2.copy(b.pos).sub(a.pos).setY(0);
        const l = d.length();
        if (l >= CROWD || l < 1e-5) continue;
        d.multiplyScalar((CROWD - l) / (2 * l));
        a.pos.sub(d);
        b.pos.add(d);
      }
    }
    for (const e of this.list) {
      const y = e.person.root.position.y;
      e.person.root.position.copy(e.pos);
      if (e.state === 'down') e.person.root.position.y = y;
    }
    // les disparus quittent la scène
    for (const e of this.list.filter((x) => x.state === 'gone')) { this.scene.remove(e.person.root); this.events.onGone?.(e); }
    this.list = this.list.filter((x) => x.state !== 'gone');
  }

  private face(e: Enemy, dir: THREE.Vector3): void {
    if (dir.lengthSq() < 1e-6) return;
    const target = Math.atan2(dir.x, dir.z);
    let d = target - e.person.root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    e.person.root.rotation.y += d * 0.25;
  }

  private move(e: Enemy, dir: THREE.Vector3, speed: number): void {
    if (dir.lengthSq() < 1e-6) return;
    this.face(e, dir);
    e.pos.addScaledVector(dir.clone().normalize(), speed * this.dt);
    this.pushOut(e.pos, 0.35);
  }

  private dt = 0.016;

  private pushOut(p: THREE.Vector3, r: number): void {
    for (const b of this.colliders) {
      const cx = THREE.MathUtils.clamp(p.x, b.min.x, b.max.x);
      const cz = THREE.MathUtils.clamp(p.z, b.min.z, b.max.z);
      const dx = p.x - cx, dz = p.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        p.x = cx + (dx / d) * r;
        p.z = cz + (dz / d) * r;
      } else {
        p.x = b.max.x + r;
      }
    }
  }
}
