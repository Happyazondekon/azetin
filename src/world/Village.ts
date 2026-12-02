import * as THREE from 'three';
import { instance, type Models, type ModelName } from './Assets';
import { groundMaterial } from './Surfaces';
import { buildPerson, randomLook, type Person, type PersonDef } from './People';
import { Sky } from './Sky';
import { FireSystem, type FireHandle } from './Fire';
import { PATHS } from '../story/Places';

// Village d'Azé-tin. Chaque élément utilise son modèle Blender (.glb) ; s'il manque,
// un bloc simple prend sa place (le jeu reste jouable).
// Repère : le sud (+Z) est la piste et le 4×4, le nord (−Z) la lagune, l'est (+X) la station.

// Calques : 0 = décor, 1 = ce que voient les yeux, 2 = ce que montre le rétroviseur (la vérité)
export const LAYER_SEEN = 1;
export const LAYER_TRUTH = 2;

export interface World {
  colliders: THREE.Box3[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  points: Record<'spawn' | 'trunk' | 'car' | 'kossi' | 'dossi' | 'stele' | 'stump' | 'station' | 'zem' | 'generator', THREE.Vector3>;
  menuFocus: THREE.Vector3;
  people: Record<string, Person>;
  sky: Sky;
  fires: THREE.Vector3[];
  car: THREE.Object3D | null;
  flameScale: number[];
  fx: FireSystem;          // le feu (flammes, braises, fumée, explosion)
  followGaze: boolean;     // les Azévi tournent la tête vers Happy (coupé pendant le flashback)
  hazardsOn: boolean;      // les warnings du 4×4 (éteints tant qu'il roule)   // intensité de chaque feu (0 = éteint) : feu de la place, lampe du chef, lampe de Mama Dossi
  update(dt: number, t: number, cam: THREE.Vector3): void;
}

// Générateur pseudo-aléatoire déterministe : le village est identique à chaque chargement
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

const mat = {
  ground: groundMaterial(),
  road: new THREE.MeshStandardMaterial({ color: 0x5a2f1c, roughness: 1 }),
  wall: new THREE.MeshStandardMaterial({ color: 0x6e4630, roughness: 0.95 }),
  ash: new THREE.MeshStandardMaterial({ color: 0x1c1a19, roughness: 1 }),
  water: new THREE.MeshStandardMaterial({ color: 0x0b1620, roughness: 0.12, metalness: 0.75 }),
  skin: new THREE.MeshStandardMaterial({ color: 0x5b3a26, roughness: 0.7 }),
  burnt: new THREE.MeshStandardMaterial({ color: 0x15100d, roughness: 1, emissive: 0x6a1c00, emissiveIntensity: 0.55 }),
};

// Bananier : un tronc et sept grandes feuilles arquées qui retombent (un seul maillage)
function bananaPlant(): THREE.Object3D {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(d, a)).normalize();
    const i = pos.length / 3;
    for (const v of [a, b, c, d]) { pos.push(v.x, v.y, v.z); nor.push(n.x, n.y, n.z); }
    idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  };
  const H = 1.5;
  for (let k = 0; k < 7; k++) {
    const yaw = k * 2.4 + 0.3, dir = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), side = new THREE.Vector3(dir.z, 0, -dir.x);
    const L = 1.5 + (k % 3) * 0.25, rise = 0.5 + (k % 2) * 0.3, y0 = H - 0.1 - (k % 3) * 0.12;
    const at = (t: number) => dir.clone().multiplyScalar(t * L).add(new THREE.Vector3(0, y0 + Math.sin(t * Math.PI * 0.75) * rise - t * t * 0.7, 0));
    for (let j = 0; j < 6; j++) {
      const t0 = j / 6, t1 = (j + 1) / 6;
      const w0 = Math.sin(Math.max(0.12, t0) * Math.PI) * 0.26, w1 = Math.sin(Math.max(0.12, t1) * Math.PI) * 0.26;
      const p0 = at(t0), p1 = at(t1);
      quad(p0.clone().addScaledVector(side, -w0), p1.clone().addScaledVector(side, -w1), p1.clone().addScaledVector(side, w1), p0.clone().addScaledVector(side, w0));
    }
  }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  leaves.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  leaves.setIndex(idx);
  const g = new THREE.Group();
  g.add(new THREE.Mesh(leaves, new THREE.MeshStandardMaterial({ color: '#3d6a26', roughness: 0.8, side: THREE.DoubleSide })));
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, H, 7), new THREE.MeshStandardMaterial({ color: '#5a5a2c', roughness: 0.95 }));
  trunk.position.y = H / 2;
  g.add(trunk);
  return g;
}

// Canari : jarre de terre cuite (l'eau fraîche devant la case)
function clayPot(): THREE.Object3D {
  const pts = [[0, 0], [0.12, 0.01], [0.2, 0.08], [0.24, 0.2], [0.23, 0.34], [0.17, 0.46], [0.1, 0.54], [0.09, 0.6], [0.12, 0.64], [0.09, 0.64]].map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(pts, 14);
  geo.computeVertexNormals();
  const g = new THREE.Group();
  g.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#5e2f1c', roughness: 0.9 })));
  return g;
}

export function buildVillage(scene: THREE.Scene, models: Models): World {
  const colliders: THREE.Box3[] = [];
  const addBox = (minX: number, minZ: number, maxX: number, maxZ: number) =>
    colliders.push(new THREE.Box3(new THREE.Vector3(minX, 0, minZ), new THREE.Vector3(maxX, 3, maxZ)));
  const addRect = (x: number, z: number, w: number, d: number) => addBox(x - w / 2, z - d / 2, x + w / 2, z + d / 2);

  // Pose un modèle ; sinon un bloc gris de la taille donnée
  // Arbres, herbes, buissons et bidons : des centaines de copies du même modèle. Au lieu d'un objet
  // par copie, on les regroupe (une seule commande de dessin par morceau et par zone de 40 m).
  const batched = new Set<ModelName>(['tr-coco', 'tr-mango', 'tr-neem', 'tr-bush', 'tr-grass', 'jerrycan']);
  const batches = new Map<string, { mesh: THREE.Mesh; local: THREE.Matrix4; mats: THREE.Matrix4[]; shadow: boolean }>();
  const _m4 = new THREE.Matrix4(), _q4 = new THREE.Quaternion(), _y = new THREE.Vector3(0, 1, 0);
  const extra: Record<string, THREE.Object3D> = {};
  const batch = (name: string, x: number, z: number, ry: number, scale: number): boolean => {
    const src = (extra[name] ?? models[name as ModelName]);
    if (!src) return false;
    src.updateMatrixWorld(true);
    const place = new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), _q4.setFromAxisAngle(_y, ry), new THREE.Vector3(scale, scale, scale));
    const cell = `${Math.floor(x / 40)},${Math.floor(z / 40)}`;
    src.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const key = `${name}|${m.uuid}|${cell}`;
      let b = batches.get(key);
      if (!b) batches.set(key, (b = { mesh: m, local: m.matrixWorld.clone(), mats: [], shadow: name !== 'tr-grass' && name !== 'tr-bush' }));
      b.mats.push(new THREE.Matrix4().multiplyMatrices(place, b.local));
    });
    return true;
  };
  const flushBatches = () => {
    for (const b of batches.values()) {
      const im = new THREE.InstancedMesh(b.mesh.geometry, b.mesh.material, b.mats.length);
      b.mats.forEach((mm, i) => im.setMatrixAt(i, mm));
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = b.shadow;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      scene.add(im);
    }
    batches.clear();
    void _m4;
  };

  const put = (name: ModelName, x: number, z: number, ry = 0, scale = 1, recenter = false, fallback?: [number, number, number]) => {
    if (!recenter && batched.has(name) && batch(name, x, z, ry, scale)) return null;
    const o = instance(models, name, scale, recenter);
    if (o) {
      o.position.set(x, 0, z);
      o.rotation.y = ry;
      scene.add(o);
      return o;
    }
    if (fallback) {
      const [w, h, d] = fallback;
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat.wall);
      b.position.set(x, h / 2, z);
      b.rotation.y = ry;
      b.castShadow = b.receiveShadow = true;
      scene.add(b);
      return b;
    }
    return null;
  };

  // Ciel, soleil couchant, lune, étoiles et brouillard selon l'heure (voir Sky.ts)
  const sky = new Sky(scene);

  // Sol, piste de latérite, lagune
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), mat.ground);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  // Pistes de latérite : texture faite dans la chaîne Blender (tools/blender/roadtex.py) —
  // ornières, cailloux, flaques, bords d'herbe ; tracés lissés en courbes, légèrement bombés au milieu.
  const roadTex = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/road.png`);
  roadTex.colorSpace = THREE.SRGBColorSpace;
  roadTex.wrapT = THREE.RepeatWrapping;
  roadTex.anisotropy = 8;
  const roadMat = new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.95, side: THREE.DoubleSide, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const puddleMat = new THREE.MeshStandardMaterial({ color: 0x0a0d12, roughness: 0.05, metalness: 0.85, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
  const piste = (pts: [number, number][], width: number, seed: number) => {
    const curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
    const len = curve.getLength();
    const n = Math.max(4, Math.ceil(len / 0.6));
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    const cols = [0, 0.25, 0.5, 0.75, 1];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const p = curve.getPointAt(t);
      const tg = curve.getTangentAt(t);
      const nx = -tg.z, nz = tg.x;
      const w = width * (0.92 + 0.08 * Math.sin(t * len * 0.37 + seed));
      for (const c of cols) {
        const o = (c - 0.5) * w;
        const crown = 0.035 * (1 - Math.abs(c - 0.5) * 2);
        pos.push(p.x + nx * o, 0.02 + crown, p.z + nz * o);
        uv.push(c, (t * len) / (width * 2.4));
      }
      if (i) {
        const b = (i - 1) * cols.length, k = i * cols.length;
        for (let j = 0; j < cols.length - 1; j++) idx.push(b + j, k + j, b + j + 1, b + j + 1, k + j, k + j + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, roadMat);
    m.receiveShadow = true;
    m.renderOrder = 1;
    scene.add(m);
    // touffes d'herbe le long des bords, et quelques flaques où la lune se reflète
    const r = rng(seed);
    for (let d = 1; d < len; d += 2.2 + r() * 2) {
      const t = d / len;
      const p = curve.getPointAt(t), tg = curve.getTangentAt(t);
      const side = r() < 0.5 ? -1 : 1;
      const o = side * (width * 0.5 + 0.15 + r() * 0.5);
      const gx = p.x - tg.z * o, gz = p.z + tg.x * o;
      put(r() < 0.25 ? 'tr-bush' : 'tr-grass', gx, gz, r() * 6.28, 0.5 + r() * 0.5, false);
      if (width > 3 && r() < 0.12) {
        const pd = new THREE.Mesh(new THREE.CircleGeometry(0.4 + r() * 0.5, 14), puddleMat);
        pd.rotation.x = -Math.PI / 2;
        pd.scale.set(1.6, 1, 1);
        pd.rotation.z = Math.atan2(tg.x, tg.z);
        pd.position.set(p.x + (r() - 0.5) * width * 0.4, 0.06, p.z);
        pd.renderOrder = 2;
        scene.add(pd);
      }
    }
  };
  // la grande piste qui vient du sud (là où le 4×4 est tombé en panne), puis les chemins du village
  piste([[1.8, 98], [1.4, 84], [1.2, 72], [0.6, 63], [0.2, 52], [-0.2, 43], [-0.5, 34]], 4.6, 3);
  PATHS.forEach(([a, b, pts], i) => a !== 'car' && piste(pts, (a === 'stele' && b === 'plaza') ? 3.4 : a === 'plaza' && b === 'station' ? 2.6 : 2.1, 11 + i));

  const lagoon = new THREE.Mesh(new THREE.PlaneGeometry(200, 90), mat.water);
  lagoon.rotation.x = -Math.PI / 2;
  lagoon.position.set(0, 0.03, -93);
  scene.add(lagoon);

  // --- Le 4×4 de location, calé, avant tourné vers le village (nord) ---
  const car = put('az-4x4', 1.2, 68, Math.PI, 1, false, [2, 2, 4.6]);
  // phares attachés au 4×4 (ils le suivent pendant la cinématique d'ouverture)
  addBox(0.15, 65.6, 2.25, 70.4);
  const hazards = [-0.8, 0.8].map((x) => {
    const l = new THREE.PointLight(0xff7a1a, 0, 18, 1.6); // les warnings se voient de loin : on retrouve le 4×4
    if (car) { l.position.set(-x, 1.0, -2.5); car.add(l); } else { l.position.set(1.2 + x, 1.0, 70.5); scene.add(l); }
    return l;
  });
  for (const x of [-0.65, 0.65]) {
    const head = new THREE.SpotLight(0xdfe6ff, 60, 38, 0.38, 0.6, 1.2);
    if (car) {
      // repère du modèle : l'avant est vers +Z (le 4×4 est tourné vers le nord)
      head.position.set(x, 1.05, 2.4);
      head.target.position.set(x * 3, -1, 28);
      car.add(head, head.target);
    } else {
      head.position.set(1.2 + x, 1.05, 65.3);
      head.target.position.set(1.2 + x * 3, 0, 40);
      scene.add(head, head.target);
    }
  }

  // --- Panneau calciné et stèle des morts ---
  put('az-sign', 3.6, 62, 0, 1, false, [2, 2.4, 0.1]);
  addRect(2.75, 62, 0.2, 0.2);
  addRect(4.45, 62, 0.2, 0.2);
  put('az-stele', -3.2, 32, 0, 1, false, [1.2, 2.1, 0.3]);
  addRect(-3.2, 32, 1.6, 0.8);

  // --- Cases : [modèle, x, z, rotation, échelle, largeur, profondeur] (porte vers le sud) ---
  type Hut = [ModelName, number, number, number, number, number, number];
  const huts: Hut[] = [
    ['az-hut-burnt', -8, -7, 0, 1, 4, 3.5],
    ['az-hut-burnt', 14, -11, 0.2, 1, 4, 3.5],
    ['az-hut-thatch', -23, -6, 0.1, 1, 4, 3.5],
    ['az-hut-tin', 20, 14, -0.15, 1, 4.5, 4],
    ['az-hut-burnt', -12, 18, 0.3, 1, 4, 3.5],
    ['az-hut-thatch', 7, 21, 0, 1, 4, 3.5],
    ['az-hut-burnt', 24, -23, -0.4, 1, 4, 3.5],
    ['az-hut-tin', -27, -22, 0.25, 1.3, 5.9, 5.2], // case du chef Houngbo
    ['az-hut-burnt', 12, -33, 0, 1, 4, 3.5],
    ['az-hut-burnt', -19, -38, 0.5, 1, 4, 3.5],
    ['az-hut-thatch', 28, 4, -0.6, 1, 4, 3.5],
    ['az-hut-tin', 31, 22, 0.4, 1, 4.5, 4],
    ['az-hut-thatch', -33, 6, 0.2, 1, 4, 3.5],
  ];
  for (const [name, x, z, ry, s, w, d] of huts) {
    put(name, x, z, ry, s, false, [w, 2.6, d]);
    // collision : les murs (rotation ignorée, les angles sont faibles)
    addRect(x, z, w, d);
  }

  // --- Atelier de Kossi (ouvert au sud) et buvette de Mama Dossi ---
  put('az-atelier', -16, 4, 0, 1, false, [5, 2.7, 4]);
  addBox(-18.6, 1.8, -13.4, 2.2);   // mur du fond
  addBox(-18.6, 2.0, -18.3, 6.0);   // muret de côté
  addBox(-13.6, 4.6, -12.6, 5.6);   // pneus empilés
  put('az-buvette', 9, 4, 0, 1, false, [4, 2.3, 3]);
  addRect(9, 4, 4, 3);
  addBox(8.0, 6.3, 10.0, 7.1);      // comptoir

  // --- Maison du guérisseur et asen dans sa cour ---
  put('az-healer', -6, -34, 0, 1, false, [5.2, 2.6, 4.2]);
  addRect(-6, -34, 5.2, 4.2);
  addBox(-10.2, -29.0, -7.6, -28.8);  // palissade gauche
  addBox(-4.4, -29.0, -1.8, -28.8);   // palissade droite
  put('az-asen', -4.6, -30.6, 0, 1, false, [1, 1.4, 1]);

  // --- Souche de l'iroko Loko ---
  put('az-stump', 0, -20, 0.4, 1, false, [3.4, 2.2, 3.4]);
  addRect(0, -20, 3.6, 3.6);

  // --- Station de kpayo en ruine (est) ---
  put('az-station', 38, -6, 0, 1, false, [14, 0.4, 10]);
  for (const [x, z] of [[32, -10], [44, -10], [32, -2], [44, -2]]) addRect(x, z, 0.5, 0.5);
  addRect(41.6, -8.4, 3.0, 2.5); // cabane calcinée
  put('generator', 34.5, -0.6, -0.6, 1, true, [1.2, 1, 0.8]);
  addRect(34.5, -0.6, 1.4, 1.1);
  const station = new THREE.Vector3(38, 0, -6);
  const ember = new THREE.PointLight(0xff5a14, 14, 26, 1.4);
  ember.position.set(37, 1.2, -6);
  scene.add(ember);
  const r = rng(7);
  for (let i = 0; i < 6; i++) put('jerrycan', 31 + r() * 3, -9 + r() * 6, r() * 6, 1);

  // --- Petits objets du village ---
  put('ob-zem', -30, 15, 1.1, 1, false, [0.7, 1.2, 2]);       // taxi-moto abandonné (chambre à air)
  addRect(-30, 15, 1.6, 1.6);
  put('ob-tires', -19.5, 8.5, 0.3, 1, false);
  put('barrel', -11.8, 6.2, 0, 0.7, false);
  put('gas-bottle', 11.6, 5.6, 0, 0.45, false);
  for (const [x, z, ry] of [[-10, -47, 0.3], [-4, -48, -0.2], [6, -47.5, 0.1]]) put('pirogue', x, z, ry + Math.PI / 2, 0.36, true, [0.8, 0.4, 5]);

  // --- Arbres : cocotiers, manguiers, neems, buissons, herbes (déterministes) ---
  const trees: ModelName[] = ['tr-coco', 'tr-coco', 'tr-coco', 'tr-mango', 'tr-neem'];
  const pr = rng(42);
  // zones à garder dégagées : devant l'atelier, la buvette, la maison du guérisseur, la souche, la station
  const clear: [number, number, number, number][] = [[-19, 1, -12, 11], [6, 2, 12, 10], [-11, -36, -1, -26], [-5, -25, 5, -15], [30, -12, 46, 1], [-5, 5, 5, 14], [-31, -21, -19, -14], [-36, 4, -30, 11], [-4, 28, 1, 33], [-9, -47, 7, -41]];
  const free = (x: number, z: number, m: number) =>
    !colliders.some((b) => x > b.min.x - m && x < b.max.x + m && z > b.min.z - m && z < b.max.z + m) && !(Math.abs(x) < 4 && z > 20)
    && !clear.some(([x0, z0, x1, z1]) => x > x0 && x < x1 && z > z0 && z < z1);
  for (let i = 0; i < 70; i++) {
    const x = (pr() - 0.5) * 120, z = -44 + pr() * 128;
    if (Math.abs(x - 38) < 9 && Math.abs(z + 6) < 7) continue; // pas sur la station
    if (!free(x, z, 3)) continue;
    const name = trees[Math.floor(pr() * trees.length)];
    put(name, x, z, pr() * 6.28, 0.8 + pr() * 0.4, false, [0.4, 6, 0.4]);
    addRect(x, z, 0.6, 0.6);
  }
  for (let i = 0; i < 240; i++) {
    const x = (pr() - 0.5) * 110, z = -44 + pr() * 124;
    if (!free(x, z, 0.8)) continue;
    put(pr() < 0.4 ? 'tr-bush' : 'tr-grass', x, z, pr() * 6.28, 0.7 + pr() * 0.6, false);
  }

  // --- Comme sur les illustrations : la brousse serrée autour du village (silhouettes sur le ciel),
  // des bananiers derrière les cases, des canaris (jarres de terre) devant les portes ---
  extra.banana = bananaPlant();
  extra.pot = clayPot();
  const fr = rng(77);
  for (let i = 0; i < 260; i++) {
    // bandes hors des limites de marche : est, ouest et nord (au sud, la lagune reste ouverte)
    const band = fr();
    const x = band < 0.36 ? 72 + fr() * 26 : band < 0.72 ? -72 - fr() * 26 : (fr() - 0.5) * 190;
    const z = band < 0.72 ? -50 + fr() * 165 : 95 + fr() * 24;
    batch(fr() < 0.55 ? 'tr-coco' : fr() < 0.5 ? 'tr-mango' : 'tr-neem', x, z, fr() * 6.28, 0.9 + fr() * 0.6);
    if (fr() < 0.6) batch(fr() < 0.5 ? 'banana' : 'tr-bush', x + (fr() - 0.5) * 6, z + (fr() - 0.5) * 6, fr() * 6.28, 0.9 + fr() * 0.5);
  }
  for (const [, hx, hz, , hs, w, d] of huts) {
    // 2 à 4 bananiers autour de la case, 1 à 3 canaris près de la porte (côté sud)
    for (let k = 0, n = 2 + Math.floor(fr() * 3); k < n; k++) {
      const a = fr() * Math.PI * 2, rr = Math.max(w, d) * 0.5 * hs + 1.2 + fr() * 1.8;
      const x = hx + Math.cos(a) * rr, z = hz + Math.sin(a) * rr;
      if (z > hz + d * 0.4 && Math.abs(x - hx) < w * 0.6) continue; // pas devant la porte
      if (!free(x, z, 0.6)) continue;
      batch('banana', x, z, fr() * 6.28, 0.8 + fr() * 0.5);
      addRect(x, z, 0.4, 0.4);
    }
    for (let k = 0, n = 1 + Math.floor(fr() * 3); k < n; k++) {
      const x = hx + (fr() < 0.5 ? -1 : 1) * (w * 0.5 * hs + 0.2 + fr() * 0.4), z = hz + d * 0.5 * hs + 0.1 + fr() * 0.8;
      if (!free(x, z, 0.3)) continue;
      batch('pot', x, z, fr() * 6.28, 0.7 + fr() * 0.6);
    }
  }

  // --- Habitants : apparence « vue » (calque 1) et « vérité » (calque 2, dans le rétroviseur) ---
  const people: Record<string, Person> = {};
  const capsule = (x: number, z: number, ry: number, azevi: boolean) => {
    // repli si les corps ne sont pas chargés
    for (const truth of [false, true]) {
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 0.95, 4, 10), truth && azevi ? mat.burnt : mat.skin);
      m.position.set(x, 0.75, z);
      m.rotation.y = ry;
      m.layers.set(truth ? LAYER_TRUTH : LAYER_SEEN);
      scene.add(m);
    }
  };
  // Tabouret africain : une assise ronde légèrement creusée, une colonne sculptée (bagues), un socle rond
  const stoolMat = new THREE.MeshStandardMaterial({ color: 0x5b3a22, roughness: 0.82, metalness: 0 });
  stoolMat.name = 'az_wood_stool';
  const stoolGeo = (() => {
    const pts: THREE.Vector2[] = [];
    const prof: [number, number][] = [
      [0, 0], [0.15, 0], [0.155, 0.02], [0.13, 0.045], [0.075, 0.07], [0.06, 0.1], [0.085, 0.13], [0.06, 0.16],
      [0.05, 0.2], [0.07, 0.235], [0.05, 0.27], [0.06, 0.3], [0.1, 0.33], [0.16, 0.355], [0.175, 0.375], [0.17, 0.39], [0.15, 0.392], [0.1, 0.383], [0, 0.38],
    ];
    for (const [r, y] of prof) pts.push(new THREE.Vector2(r, y));
    const g = new THREE.LatheGeometry(pts, 14);
    g.computeVertexNormals();
    return g;
  })();
  const stool = (top: number): THREE.Mesh => {
    const m = new THREE.Mesh(stoolGeo, stoolMat);
    m.scale.set(1, top / 0.39, 1);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };
  const place = (def: PersonDef, x: number, z: number, ry: number) => {
    const p = buildPerson(models, def);
    if (p) {
      p.root.position.set(x, 0, z);
      p.root.rotation.y = ry;
      // sa place : un Brûlé battu y revient, reformé de ses cendres ; un villageois déplacé y retourne
      p.root.userData.home = { x, z, ry, pose: def.pose ?? 'Idle_Loop', slow: def.slow };
      scene.add(p.root);
      people[def.id] = p;
    } else capsule(x, z, ry, def.azevi);
    if (def.id !== 'ayaba') addRect(x, z, 0.6, 0.6); // Ayaba se déplace : pas d'obstacle fixe
  };
  // Kossi, vivant, dans son atelier
  place({ id: 'kossi', sex: 'm', height: 1.8, skin: '#4e3020', top: 'chemise', wax: ['#2b3f63', '#c9a23a', '#e8e0cc'], hair: 'short04', beard: true, azevi: false, pose: 'Idle_Loop', pants: '#3a3226', shoe: 'tapette', shoeColor: ['#2f6fb3', '#1c2440'] }, -16, 5.2, 0);
  // Mama Dossi, Azévi, derrière son comptoir
  place({ id: 'dossi', sex: 'f', height: 1.66, skin: '#5b3a26', top: 'robe', wax: ['#a8261c', '#f2c14e', '#1d3557'], gele: true, shoe: 'babouche', shoeColor: ['#d8cfb8', '#6a4a2a'], azevi: true, pose: 'Idle_Talking_Loop', slow: 0.7 }, 9, 6.0, 0);
  // Ayaba, 10 ans : morte noyée, pas brûlée (elle n'est pas Azévi). Elle attend Happy près de la stèle.
  place({ id: 'ayaba', sex: 'f', height: 1.3, skin: '#4a2e1e', top: 'haut', wax: ['#1f4f8f', '#f2c14e', '#e8e0cc'], topWax: ['#d9d2c3', '#cfc8b8', '#c4bcab'], hair: 'braid01', azevi: false, truth: 'wet', child: true, shoe: 'none', pose: 'Idle_Loop' }, -1.6, 30.5, 0.3);

  // Les villageois d'Azé-tin (tous Azévi) : immobiles devant leurs cases, assis, accroupis autour d'un feu
  type V = [number, number, number, 'm' | 'f', PersonDef['pose'], number?];
  const villagers: V[] = [
    [-8, -4.4, 0, 'm', 'Idle_Loop'], [20, 16.6, 0.4, 'f', 'Idle_Loop'], [7, 23.4, -0.3, 'm', 'Idle_Loop'], [-23, -3.6, 0.2, 'f', 'Idle_Loop'],
    [-21.6, -3.9, -0.5, 'm', 'Sitting_Idle_Loop'], [28.5, 6.6, -0.7, 'f', 'Idle_Loop'], [31, 24.8, 0.4, 'm', 'Idle_Loop'],
    [-33, 8.6, 0.2, 'f', 'Sitting_Idle_Loop'], [-27, -18.6, 0.25, 'm', 'Idle_Loop'], [-25.4, -18.9, 0.1, 'f', 'Idle_Loop'],
    // près de la lagune
    [-6, -44, 3.1, 'm', 'Idle_Loop'], [4, -44.5, 2.9, 'f', 'Idle_Loop'],
    // le long des chemins et devant les cases : on les croise, ils ne disent rien
    [-12, 12.5, 2.2, 'f', 'Idle_Loop'], [14, 18, -2.4, 'm', 'Idle_Loop'], [22, 2, -1.3, 'f', 'Idle_Loop'], [-30, 2, 1.2, 'm', 'Idle_Loop'],
    [-5, 16, 2.8, 'f', 'Idle_Loop'], [6, 16.5, -2.9, 'm', 'Idle_Loop'], [16, -6, -0.6, 'f', 'Idle_Loop'],
  ];
  // autour du feu de la place : huit habitants, chacun sur son petit tabouret, face aux flammes (personne ne mange)
  for (let k = 0; k < 8; k++) {
    const a = k * (Math.PI * 2) / 8 + 0.2;
    const x = Math.sin(a) * 2.6, z = 9.4 + Math.cos(a) * 2.6;
    villagers.push([x, z, Math.atan2(-x, 9.4 - z), k % 2 ? 'f' : 'm', k === 3 || k === 6 ? 'Sitting_Talking_Loop' : 'Sitting_Idle_Loop', 0.1]);
  }
  villagers.forEach(([x, z, ry, sex, pose, slow], i) => {
    // chaque habitant a sa propre allure (tenue, coiffure, chaussures, visage, âge)
    const { elder, ...look } = randomLook(`azetin-v${i}`, sex);
    place({ id: `v${i}`, ...look, azevi: true, pose, slow: slow ?? (elder ? 0.08 : 0.12) }, x, z, ry);
    // assis : un petit tabouret africain en bois sculpté, juste sous le bassin (27 cm derrière les pieds)
    if (pose === 'Sitting_Idle_Loop' || pose === 'Sitting_Talking_Loop') {
      const h = people[`v${i}`]?.def.height ?? 1.6;
      const st = stool(0.41 * (h / 1.6));
      st.position.set(x - Math.sin(ry) * 0.27, 0, z - Math.cos(ry) * 0.27);
      st.rotation.y = ry + i;
      scene.add(st);
    }
  });

  // --- Feux et lampes : des flammes qui brûlent pour personne ---
  const fx = new FireSystem(scene);
  const fires: THREE.Vector3[] = [];
  const flames: FireHandle[] = [];
  const logMat = new THREE.MeshStandardMaterial({ color: 0x1a120c, roughness: 1 });
  const fire = (x: number, z: number, big: boolean, y = 0) => {
    if (big) {
      const g = new THREE.Group();
      for (let k = 0; k < 5; k++) {
        const log = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.9, 6), logMat);
        log.rotation.set(Math.PI / 2 - 0.35, k * Math.PI * 0.4, 0);
        log.position.y = 0.14;
        g.add(log);
      }
      g.position.set(x, 0, z);
      scene.add(g);
      flames.push(fx.add(new THREE.Vector3(x, 0.05, z), 1.15, { smoke: true }));
    } else {
      // une lampe tempête (modèle Blender) avec sa petite flamme
      const lampObj = put('az-lamp', x, z, 0, 1.6, true);
      if (lampObj) lampObj.position.y = y;
      flames.push(fx.add(new THREE.Vector3(x, y + 0.2, z), 0.1, { smoke: false, embers: false, color: 0xffb060 }));
    }
    fires.push(new THREE.Vector3(x, 0, z));
    addRect(x, z, big ? 0.9 : 0.4, big ? 0.9 : 0.4);
  };
  fire(0, 9.4, true);       // feu de la place
  fire(-27, -16.8, false, 0);    // devant la case du chef (lampe posée au sol)
  fire(9.9, 6.5, false, 1.02);   // lampe à pétrole sur le comptoir de Mama Dossi
  // la station couve encore : des braises qui fument dans les ruines, dix ans après
  for (const [x, z, sz] of [[36.5, -8.5, 0.35], [41, -3.5, 0.25], [34, -4, 0.2], [43, -9, 0.3]]) fx.add(new THREE.Vector3(x, 0.05, z), sz, { smoke: true, light: sz > 0.3 });

  let hazardT = 0;
  flushBatches();
  return {
    colliders,
    bounds: { minX: -70, maxX: 70, minZ: -46, maxZ: 92 },
    points: {
      spawn: new THREE.Vector3(-0.7, 0, 67),
      car: new THREE.Vector3(1.2, 0, 68),
      trunk: new THREE.Vector3(1.2, 0, 71.2),
      kossi: new THREE.Vector3(-16, 0, 5.2),
      dossi: new THREE.Vector3(9, 0, 6.0),
      stele: new THREE.Vector3(-3.2, 0, 32.8),
      stump: new THREE.Vector3(0, 0, -20),
      station,
      zem: new THREE.Vector3(-30, 0, 15),
      generator: new THREE.Vector3(34.5, 0, -0.6),
    },
    menuFocus: new THREE.Vector3(2.2, 1.2, 65),
    people,
    sky,
    fires,
    car,
    flameScale: [1, 1, 1],
    fx,
    followGaze: true,
    hazardsOn: true,
    update(dt, t, cam) {
      // seuls les habitants proches s'animent ; au-delà du brouillard, ils sont cachés
      for (const p of Object.values(people)) {
        const d2 = p.root.position.distanceToSquared(cam);
        const far = d2 > 42 * 42;
        p.root.visible = !far && !p.root.userData.vanished;
        if (far) continue;
        // de loin, l'animation avance une image sur 2 ou 3, et l'habitant ne projette plus d'ombre
        p.update(dt, d2 < 16 * 16 ? 1 : d2 < 28 * 28 ? 2 : 3);
        const shadow = d2 < 22 * 22;
        if (p.root.userData.shadow !== shadow) { p.root.userData.shadow = shadow; for (const m of p.meshes) m.castShadow = shadow; }
      }
      flames.forEach((f, i) => (f.power = Math.min(1.6, this.flameScale[i])));
      fx.update(dt, cam);
      // Les Azévi proches tournent la tête (tout le corps) pour suivre Happy, puis reprennent leur pose
      for (const [id, p] of Object.entries(people)) {
        if (!this.followGaze || !p.def.azevi || id === 'dossi' || !p.root.visible) continue;
        const base = (p.root.userData.baseRy ??= p.root.rotation.y) as number;
        const dx = cam.x - p.root.position.x, dz = cam.z - p.root.position.z;
        const near = dx * dx + dz * dz < 10 * 10;
        // assis ou accroupis : seule la tête se tourne vers Happy, le corps reste face au feu
        if (/Sitting|Crouch/.test(p.root.userData.home?.pose ?? '') && !p.root.userData.standing) {
          p.lookAt = dx * dx + dz * dz < 13 * 13 ? cam : null;
          continue;
        }
        p.lookAt = null;
        const target = near ? Math.atan2(dx, dz) : base;
        let d = target - p.root.rotation.y;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        p.root.rotation.y += d * Math.min(1, dt * (near ? 0.9 : 0.4));
      }
      hazardT += dt;
      const on = Math.floor(hazardT * 1.6) % 2 === 0;
      for (const h of hazards) h.intensity = on && this.hazardsOn ? 16 : 0;
      ember.intensity = 13 + Math.sin(t * 7.3) * 3 + Math.sin(t * 13.1) * 2;
    },
  };
}
