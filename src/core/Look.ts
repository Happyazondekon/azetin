// Le rendu « cinéma » d'Azé-tin : occlusion ambiante, halo des braises, étalonnage lune/braise, grain, vignette.
// Trois niveaux de qualité (téléphone > Réglages), et le jeu baisse tout seul d'un cran si l'ordinateur peine.
import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, Effect, BloomEffect, ToneMappingEffect, ToneMappingMode,
  VignetteEffect, NoiseEffect, BlendFunction, EffectAttribute, SMAAEffect, BrightnessContrastEffect, HueSaturationEffect,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

export type Quality = 'high' | 'medium' | 'low';
const KEY = 'azetin.quality';

export function savedQuality(): Quality {
  try { return (localStorage.getItem(KEY) as Quality) || 'high'; } catch { return 'high'; }
}

// Étalonnage « braise et lune » : les ombres tirent vers le bleu de la nuit, les lumières vers l'orange des flammes
class MoonEmberEffect extends Effect {
  constructor() {
    super('MoonEmber', /* glsl */ `
      uniform float strength;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec3 c = inputColor.rgb;
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        float sh = 1.0 - smoothstep(0.0, 0.32, l);
        float hi = smoothstep(0.38, 0.95, l);
        c = mix(c, c * vec3(0.86, 0.97, 1.22), sh * strength);
        c = mix(c, c * vec3(1.1, 0.98, 0.84), hi * strength);
        outputColor = vec4(c, inputColor.a);
      }`, { uniforms: new Map([['strength', new THREE.Uniform(0.85)]]) });
  }
}

// Rendu « BD horreur » : un trait d'encre autour des silhouettes et des cassures (lu dans la profondeur,
// insensible au sol plat), un trait plus fin sur les fortes différences de lumière, et des aplats de couleur
// légèrement « peints » (la lumière se pose en quelques paliers, comme dans les illustrations).
class ComicEffect extends Effect {
  constructor() {
    super('Comic', /* glsl */ `
      uniform float ink;
      uniform float bands;
      uniform float far;
      uniform float lift;
      float invZ(const in vec2 uv) { return 1.0 / max(0.05, -getViewZ(readDepth(uv))); }
      float lum(const in vec2 uv) { return log2(1.0 + 6.0 * dot(texture2D(inputBuffer, uv).rgb, vec3(0.2126, 0.7152, 0.0722))); }
      void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
        vec2 t = texelSize * max(1.4, resolution.y / 640.0);
        float zc = max(0.05, -getViewZ(depth));
        float ic = 1.0 / zc;
        // silhouettes et plis : la courbure de 1/z (nulle sur un plan, forte sur un bord)
        float lap = abs(invZ(uv + vec2(t.x, 0.0)) + invZ(uv - vec2(t.x, 0.0)) + invZ(uv + vec2(0.0, t.y)) + invZ(uv - vec2(0.0, t.y)) - 4.0 * ic) * zc;
        float dl = abs(invZ(uv + t) + invZ(uv - t) - 2.0 * ic) * zc + abs(invZ(uv + vec2(t.x, -t.y)) + invZ(uv - vec2(t.x, -t.y)) - 2.0 * ic) * zc;
        float e = smoothstep(0.025, 0.1, max(lap, dl * 0.8));
        // traits fins sur les grosses cassures de lumière (pli d'un pagne, bord d'une ombre)
        float gx = lum(uv + vec2(t.x, 0.0)) - lum(uv - vec2(t.x, 0.0));
        float gy = lum(uv + vec2(0.0, t.y)) - lum(uv - vec2(0.0, t.y));
        e = max(e, smoothstep(0.7, 1.3, length(vec2(gx, gy))) * 0.25);
        // de loin, le trait s'efface (pas de gribouillis dans le brouillard) ; le ciel n'a pas de trait
        e *= 1.0 - smoothstep(far * 0.45, far, zc) * 0.75;
        // les illustrations sont plus claires que la nuit réelle : on ouvre un peu les ombres
        vec3 c = inputColor.rgb;
        c *= mix(lift, 1.0, smoothstep(0.15, 0.9, dot(c, vec3(0.2126, 0.7152, 0.0722))));
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        // aplats : la lumière se range en paliers doux
        float ll = log2(1.0 + l * 8.0) * bands;
        float q = (floor(ll) + smoothstep(0.35, 0.65, fract(ll))) / bands;
        float lq = (exp2(q) - 1.0) / 8.0;
        c *= mix(1.0, lq / max(l, 1e-4), 0.2 * smoothstep(0.03, 0.22, l));
        // couleurs franches, comme à l'encre et à la gouache
        c = max(vec3(0.0), mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.12));
        outputColor = vec4(mix(c, vec3(0.012, 0.008, 0.006), clamp(e * ink, 0.0, 0.92)), inputColor.a);
      }`, {
      attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION,
      uniforms: new Map([['ink', new THREE.Uniform(0.3)], ['bands', new THREE.Uniform(3.2)], ['far', new THREE.Uniform(70)], ['lift', new THREE.Uniform(1.3)]]),
    });
  }
}

export class Look {
  readonly composer: EffectComposer;
  quality: Quality;
  private ao: N8AOPostPass;
  private bloom: BloomEffect;
  private noise: NoiseEffect;
  private finish: EffectPass;
  private hdr: EffectPass;
  private comic: EffectPass;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, quality: Quality) {
    this.quality = quality;
    renderer.toneMapping = THREE.NoToneMapping; // le ton se fait à la fin, dans la chaîne d'effets
    this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
    this.composer.addPass(new RenderPass(scene, camera));

    // ombres de contact : coins, pieds des murs, sous les gens
    this.ao = new N8AOPostPass(scene, camera, innerWidth, innerHeight);
    this.ao.configuration.aoRadius = 1.4;
    this.ao.configuration.distanceFalloff = 0.8;
    this.ao.configuration.intensity = 2.6;
    this.ao.configuration.color = new THREE.Color(0x05060a);
    this.ao.configuration.gammaCorrection = false;
    this.ao.setQualityMode('Medium');
    this.composer.addPass(this.ao);

    // le trait d'encre et les aplats « BD »
    this.comic = new EffectPass(camera, new ComicEffect());
    this.composer.addPass(this.comic);

    // les flammes, les lampes et les yeux brillent vraiment
    this.bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 0.85, luminanceSmoothing: 0.3, intensity: 0.95, radius: 0.7 });
    this.hdr = new EffectPass(camera, this.bloom, new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }));
    this.composer.addPass(this.hdr);

    this.noise = new NoiseEffect({ blendFunction: BlendFunction.OVERLAY, premultiply: false });
    this.noise.blendMode.opacity.value = 0.14;
    const vignette = new VignetteEffect({ offset: 0.35, darkness: 0.6 });
    const grade = new BrightnessContrastEffect({ contrast: 0.14, brightness: 0.045 });
    const sat = new HueSaturationEffect({ saturation: 0.1 });
    this.finish = new EffectPass(camera, new MoonEmberEffect(), grade, sat, vignette, this.noise, new SMAAEffect());
    this.composer.addPass(this.finish);
    this.setQuality(quality);
  }

  setQuality(q: Quality, save = true): void {
    this.quality = q;
    if (save) try { localStorage.setItem(KEY, q); } catch { /* rien */ }
    this.ao.enabled = q === 'high';
    this.ao.configuration.halfRes = q !== 'high';
    this.bloom.intensity = q === 'low' ? 0.7 : 0.95;
    this.bloom.resolution.height = q === 'high' ? 480 : 300;
  }

  setSize(w: number, h: number): void {
    this.composer.setSize(w, h);
  }

  render(dt: number): void {
    this.composer.render(dt);
  }
}
