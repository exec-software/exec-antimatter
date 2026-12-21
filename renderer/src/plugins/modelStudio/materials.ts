import * as THREE from 'three';
import type { FrameMode, ModelDocument, ModelMaterial, ModelShader, ShaderKind, TextureSlot } from '../../../../src/api/modelStudio';

/**
 * Turning the document's materials and shaders into something three.js will draw.
 *
 * The document deliberately does not store a three.js material — it stores the *decisions*, and
 * this is where they become a material. That indirection is what makes the shader manager work:
 * changing a material's `shaderId` is one field, and the surface is rebuilt here under a
 * different class with the same parameters, rather than every material having to be re-authored.
 *
 * Frame modes layer on top. A mode like `normals` or `uv` replaces the material outright because
 * it is asking a question about the geometry rather than about the surface; `shaded-wireframe`
 * keeps the material and adds an overlay, because the question there is how the two relate.
 */

export interface TextureResolver {
  /** A URL for the asset behind a texture id, or null when it has none on this machine. */
  (textureId: string): string | null;
}

const colour = (hex: string, srgb = true) => {
  const value = new THREE.Color(hex);
  // Base colour and emissive are authored as sRGB hex, which is what a colour picker gives and
  // what the document stores; three works in linear, so anything that is a colour converts and
  // anything that is data does not.
  return srgb ? value.convertSRGBToLinear() : value;
};

/** Load a texture for a slot, with the colour space the slot requires. */
function loadTexture(url: string, slot: TextureSlot, cache: Map<string, THREE.Texture>): THREE.Texture {
  const key = `${url}#${slot}`;
  const existing = cache.get(key);
  if (existing) return existing;
  const texture = new THREE.TextureLoader().load(url);
  texture.colorSpace = slot === 'baseColor' || slot === 'emissive' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.flipY = false;
  texture.anisotropy = 8;
  cache.set(key, texture);
  return texture;
}

/** The uv-checker mode's shader: hue from u, value from v, with a grid so stretching shows. */
const UV_FRAGMENT = `
varying vec2 vUvCoord;
vec3 hue(float h) {
  return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
}
void main() {
  vec2 grid = abs(fract(vUvCoord * 16.0) - 0.5);
  float line = smoothstep(0.46, 0.5, max(grid.x, grid.y));
  vec3 base = mix(hue(vUvCoord.x) * (0.35 + 0.65 * vUvCoord.y), vec3(1.0), line * 0.65);
  gl_FragColor = vec4(base, 1.0);
}`;

const UV_VERTEX = `
varying vec2 vUvCoord;
void main() {
  vUvCoord = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** A matcap generated rather than fetched, so the mode needs no shipped image asset. */
function studioMatcap(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(size * 0.35, size * 0.3, size * 0.05, size * 0.5, size * 0.5, size * 0.6);
    gradient.addColorStop(0, '#ffffff');
    gradient.addColorStop(0.35, '#b9c0cc');
    gradient.addColorStop(0.75, '#4d5663');
    gradient.addColorStop(1, '#14171c');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

let matcap: THREE.Texture | null = null;

export interface BuiltMaterial {
  material: THREE.Material;
  /** Why the surface may not look as intended, when something is missing. */
  warning: string | null;
}

/**
 * Build the material a mesh is drawn with, under its document shader.
 *
 * `custom` falls back to `standard` when it has no fragment source rather than drawing nothing:
 * a half-written custom shader is a normal state to be in while writing one, and a black model
 * is a worse report of that than a shaded model with a warning beside it.
 */
export function buildMaterial(
  document: ModelDocument,
  material: ModelMaterial,
  resolve: TextureResolver,
  cache: Map<string, THREE.Texture>,
): BuiltMaterial {
  const shader = document.shaders.find((entry) => entry.id === material.shaderId);
  if (!shader) return { material: new THREE.MeshStandardMaterial({ color: colour(material.baseColor) }), warning: 'Its shader is missing.' };

  const maps: Partial<Record<TextureSlot, THREE.Texture>> = {};
  let missing = 0;
  for (const [slot, textureId] of Object.entries(material.maps) as [TextureSlot, string][]) {
    const texture = document.textures.find((entry) => entry.id === textureId);
    const url = texture ? resolve(texture.id) : null;
    if (!url) { missing += 1; continue; }
    maps[slot] = loadTexture(url, slot, cache);
  }

  const common = {
    transparent: shader.transparent || material.opacity < 1,
    opacity: material.opacity,
    side: shader.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    wireframe: shader.wireframe,
    alphaMap: maps.opacity ?? null,
  };

  let built: THREE.Material;
  if (shader.kind === 'custom' && shader.fragmentSource) {
    built = new THREE.ShaderMaterial({
      vertexShader: shader.vertexSource || UV_VERTEX.replace('vUvCoord = uv;', 'vUvCoord = uv;'),
      fragmentShader: shader.fragmentSource,
      transparent: common.transparent,
      side: common.side,
      wireframe: common.wireframe,
      uniforms: Object.fromEntries(Object.entries(shader.uniforms).map(([name, value]) => [
        name,
        { value: typeof value === 'string' ? colour(/^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff') : value },
      ])),
    });
  } else if (shader.kind === 'unlit') {
    built = new THREE.MeshBasicMaterial({ ...common, color: colour(material.baseColor), map: maps.baseColor ?? null });
  } else if (shader.kind === 'matcap') {
    matcap = matcap ?? studioMatcap();
    built = new THREE.MeshMatcapMaterial({ ...common, color: colour(material.baseColor), matcap, normalMap: maps.normal ?? null });
  } else if (shader.kind === 'toon') {
    built = new THREE.MeshToonMaterial({ ...common, color: colour(material.baseColor), map: maps.baseColor ?? null });
  } else if (shader.kind === 'phong') {
    built = new THREE.MeshPhongMaterial({
      ...common,
      color: colour(material.baseColor),
      map: maps.baseColor ?? null,
      normalMap: maps.normal ?? null,
      emissive: colour(material.emissive),
      emissiveIntensity: material.emissiveIntensity,
      shininess: (1 - material.roughness) * 100,
    });
  } else {
    const Standard = shader.kind === 'physical' ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
    built = new Standard({
      ...common,
      color: colour(material.baseColor),
      map: maps.baseColor ?? null,
      normalMap: maps.normal ?? null,
      normalScale: new THREE.Vector2(material.normalScale, material.normalScale),
      roughnessMap: maps.roughness ?? null,
      roughness: material.roughness,
      metalnessMap: maps.metallic ?? null,
      metalness: material.metallic,
      aoMap: maps.ao ?? null,
      aoMapIntensity: material.aoIntensity,
      emissive: colour(material.emissive),
      emissiveMap: maps.emissive ?? null,
      emissiveIntensity: material.emissiveIntensity,
      displacementMap: maps.height ?? null,
      displacementScale: typeof shader.uniforms.displacementScale === 'number' ? shader.uniforms.displacementScale : 0,
    });
  }

  const notes: string[] = [];
  if (missing) notes.push(`${missing} bound ${missing === 1 ? 'map is' : 'maps are'} missing on this machine.`);
  if (shader.kind === 'custom' && !shader.fragmentSource) notes.push('This custom shader has no fragment source yet, so it is drawn as standard PBR.');
  return { material: built, warning: notes.length ? notes.join(' ') : null };
}

/** The material a frame mode replaces everything with, or null when the mode keeps materials. */
export function overrideMaterial(mode: FrameMode): THREE.Material | null {
  switch (mode) {
    case 'wireframe':
      return new THREE.MeshBasicMaterial({ color: 0x8fd4ff, wireframe: true });
    case 'normals':
      return new THREE.MeshNormalMaterial({ flatShading: false });
    case 'uv':
      return new THREE.ShaderMaterial({ vertexShader: UV_VERTEX, fragmentShader: UV_FRAGMENT });
    case 'depth':
      return new THREE.MeshDepthMaterial();
    case 'matcap': {
      matcap = matcap ?? studioMatcap();
      return new THREE.MeshMatcapMaterial({ matcap });
    }
    case 'unlit':
      return new THREE.MeshBasicMaterial({ color: 0xbfc5cf });
    default:
      return null;
  }
}

/** Whether a mode draws a wireframe overlay on top of the shaded surface. */
export const overlaysWireframe = (mode: FrameMode): boolean => mode === 'shaded-wireframe';

/**
 * Lighting for an environment preset.
 *
 * Built from lights rather than an HDR image, deliberately. Shipping an environment map means
 * shipping several megabytes of someone else's photograph with its own licence, and three
 * well-placed lights judge a form better than a muddy 1K equirectangular does.
 */
export function buildEnvironment(environment: ModelDocument['view']['environment']): THREE.Object3D {
  const group = new THREE.Group();
  group.name = 'environment';
  if (environment === 'none') {
    group.add(new THREE.AmbientLight(0xffffff, 3));
    return group;
  }
  if (environment === 'sunset') {
    group.add(new THREE.HemisphereLight(0xffc98a, 0x30203a, 1.1));
    const key = new THREE.DirectionalLight(0xffb067, 3.2);
    key.position.set(-4, 2.2, 3);
    const rim = new THREE.DirectionalLight(0x6ea8ff, 1.4);
    rim.position.set(3, 1.4, -4);
    group.add(key, rim);
    return group;
  }
  if (environment === 'neutral') {
    group.add(new THREE.HemisphereLight(0xffffff, 0x555555, 1.6));
    const fill = new THREE.DirectionalLight(0xffffff, 1.6);
    fill.position.set(2, 4, 3);
    group.add(fill);
    return group;
  }
  // Studio: a three-point rig, which is what someone judging a prop is used to looking at.
  group.add(new THREE.AmbientLight(0xffffff, 0.5));
  const key = new THREE.DirectionalLight(0xffffff, 2.8);
  key.position.set(3, 4, 4);
  const fill = new THREE.DirectionalLight(0xdbe6ff, 1.1);
  fill.position.set(-4, 1.5, 2);
  const back = new THREE.DirectionalLight(0xffffff, 1.6);
  back.position.set(0, 3, -5);
  group.add(key, fill, back);
  return group;
}

export function disposeEnvironment(group: THREE.Object3D): void {
  group.traverse((node) => {
    const light = node as THREE.Light & { isLight?: boolean };
    if (light.isLight) light.dispose?.();
  });
}

const SHADER_LABELS: Record<ShaderKind, string> = {
  standard: 'Standard PBR', physical: 'Physical (clearcoat, sheen)', phong: 'Phong (classic specular)',
  toon: 'Toon (banded)', matcap: 'Matcap (no lights)', unlit: 'Unlit (flat colour)', custom: 'Custom GLSL',
};

/** Takes the kind rather than a whole shader, so a picker can label a kind it has not created yet. */
export const shaderLabel = (shader: ShaderKind | ModelShader): string =>
  SHADER_LABELS[typeof shader === 'string' ? shader : shader.kind];
