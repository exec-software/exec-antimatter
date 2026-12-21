import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import type { MeshFormat, MeshStats } from '../../../../src/api/modelStudio';

/**
 * Loading geometry, and measuring what came back.
 *
 * The measuring is the part worth writing carefully. A triangle count is the number someone sets
 * a budget against, and three different things in a glTF scene can be called "the triangle count"
 * — the sum over primitives, the sum over rendered instances, and whatever the exporter wrote in
 * its metadata. This counts rendered triangles across every primitive in the scene graph,
 * including instanced ones, because that is the figure that corresponds to what the GPU is asked
 * to do and therefore the one a budget is about.
 *
 * It runs in the renderer because this is where the parsers are. Main re-bounds everything it is
 * told through the document validator, so a wrong number here is a rejected edit rather than a
 * budget check that can be lied to.
 */

export interface LoadedGeometry {
  object: THREE.Object3D;
  stats: MeshStats;
  /** Materials the file brought with it, kept so `shaded` can show the asset as authored. */
  nativeMaterials: THREE.Material[];
}

const vector = (source: THREE.Vector3) => ({ x: source.x, y: source.y, z: source.z });

/** Count what a loaded scene actually draws. */
export function measure(root: THREE.Object3D): MeshStats {
  let vertices = 0;
  let triangles = 0;
  let submeshes = 0;
  let uvSets = 0;
  let hasNormals = false;
  let hasTangents = false;
  let hasSkin = false;
  const box = new THREE.Box3();
  let seen = false;

  root.updateMatrixWorld(true);
  root.traverse((node) => {
    const mesh = node as THREE.Mesh & { isMesh?: boolean; isSkinnedMesh?: boolean; count?: number };
    if (!mesh.isMesh || !mesh.geometry) return;
    const geometry = mesh.geometry as THREE.BufferGeometry;
    const position = geometry.getAttribute('position');
    if (!position) return;
    // An InstancedMesh draws its geometry `count` times, and a budget cares about all of them.
    const instances = typeof mesh.count === 'number' && mesh.count > 0 ? mesh.count : 1;
    const index = geometry.getIndex();
    const indices = index ? index.count : position.count;
    vertices += position.count * instances;
    triangles += Math.floor(indices / 3) * instances;
    submeshes += Math.max(1, geometry.groups.length);
    let sets = 0;
    for (const name of ['uv', 'uv1', 'uv2', 'uv3']) if (geometry.getAttribute(name)) sets += 1;
    uvSets = Math.max(uvSets, sets);
    if (geometry.getAttribute('normal')) hasNormals = true;
    if (geometry.getAttribute('tangent')) hasTangents = true;
    if (mesh.isSkinnedMesh || geometry.getAttribute('skinIndex')) hasSkin = true;
    // Bounds in the root's own space, so a document transform applies on top rather than twice.
    const local = geometry.boundingBox ?? (geometry.computeBoundingBox(), geometry.boundingBox);
    if (local) {
      const world = local.clone().applyMatrix4(mesh.matrixWorld);
      if (seen) box.union(world); else { box.copy(world); seen = true; }
    }
  });

  return {
    vertices, triangles, submeshes, uvSets, hasNormals, hasTangents, hasSkin,
    bounds: seen
      ? { min: vector(box.min), max: vector(box.max) }
      : { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } },
  };
}

function collectMaterials(root: THREE.Object3D): THREE.Material[] {
  const materials: THREE.Material[] = [];
  root.traverse((node) => {
    const mesh = node as THREE.Mesh & { isMesh?: boolean };
    if (!mesh.isMesh || !mesh.material) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!materials.includes(material)) materials.push(material);
    }
  });
  return materials;
}

/**
 * Load one mesh asset from a URL.
 *
 * glTF through `GLTFLoader`, everything else through the loader for its format, with the
 * point-cloud and raw-triangle formats wrapped in a mesh so the rest of the viewport does not
 * have to care which it got. No DRACO or KTX2 decoders are configured: both need a WASM
 * transcoder shipped beside the bundle, and claiming support for a compressed glTF that then
 * fails to parse is worse than refusing it with its own loader's message.
 */
export async function loadGeometry(url: string, format: MeshFormat): Promise<LoadedGeometry> {
  let object: THREE.Object3D;
  if (format === 'glb' || format === 'gltf') {
    const gltf = await new GLTFLoader().loadAsync(url);
    object = gltf.scene;
  } else if (format === 'obj') {
    object = await new OBJLoader().loadAsync(url);
  } else if (format === 'stl') {
    const geometry = await new STLLoader().loadAsync(url);
    geometry.computeVertexNormals();
    object = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xcccccc }));
  } else {
    const geometry = await new PLYLoader().loadAsync(url);
    geometry.computeVertexNormals();
    object = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xcccccc }));
  }
  return { object, stats: measure(object), nativeMaterials: collectMaterials(object) };
}

/**
 * Release everything a loaded object holds on the GPU.
 *
 * Not optional. Swapping between a handful of multi-megabyte bakes while reviewing them leaks a
 * GPU buffer per load otherwise, and the symptom is the whole application getting slower over an
 * afternoon rather than anything that points back here.
 */
export function disposeObject(root: THREE.Object3D): void {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh & { isMesh?: boolean };
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!material) continue;
      for (const value of Object.values(material as unknown as Record<string, unknown>)) {
        if (value && typeof value === 'object' && (value as THREE.Texture).isTexture) (value as THREE.Texture).dispose();
      }
      material.dispose();
    }
  });
}

/** Where a camera has to be to fit a box in view, at a given field of view. */
export function frameDistance(box: THREE.Box3, fov: number): { center: THREE.Vector3; distance: number } {
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const extent = Math.max(size.x, size.y, size.z) || 1;
  // A little more than the trigonometric minimum, so a framed model has air around it rather
  // than touching the edges of the viewport.
  const distance = (extent / 2) / Math.tan((fov * Math.PI) / 360) * 1.6;
  return { center, distance };
}
