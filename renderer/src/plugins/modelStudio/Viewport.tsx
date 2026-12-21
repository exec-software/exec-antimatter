import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ModelDocument, Vec3 } from '../../../../src/api/modelStudio';
import { disposeObject, frameDistance, loadGeometry } from './geometry';
import { modelAssetUrl } from './useModelStudio';
import { buildEnvironment, buildMaterial, disposeEnvironment, overlaysWireframe, overrideMaterial } from './materials';

/**
 * The viewport.
 *
 * One WebGL context for the life of the panel, and a scene rebuilt from the document rather than
 * mutated alongside it. That is the decision this file rests on: Atoma writes to the same
 * document the person is dragging in, so the viewport cannot hold its own idea of the scene and
 * reconcile it — it would drift, and the drift would show up as a mesh that is in the list but
 * not on screen.
 *
 * Geometry is cached by asset id because the assets are content-addressed. Changing a transform,
 * a material or the frame mode re-walks the scene; it does not re-download or re-parse a
 * forty-megabyte bake. Replacing geometry changes the asset id, which misses the cache, which is
 * exactly right.
 */

export interface ViewportHandle {
  frameAll(): void;
  frameMesh(meshId: string): void;
  resetCamera(): void;
  /** A PNG data URL of what is on screen, for a note or a report. */
  snapshot(): string | null;
}

interface Props {
  document: ModelDocument;
  /** A URL for one of this document's assets, or null while it is unavailable. */
  resolveAsset(assetId: string): string | null;
  /** Which mesh is selected, so the viewport can highlight it. */
  selectedMeshId: string | null;
  onSelect(meshId: string | null): void;
  /** A click in the viewport, with where it landed in model space, for anchoring a note. */
  onPick?(meshId: string, point: Vec3): void;
  /** Reported upward so the panel can show what the surface actually is, not what was intended. */
  onWarnings?(warnings: string[]): void;
  className?: string;
}

interface Entry {
  object: THREE.Object3D;
  assetId: string;
}

/**
 * The drawable nodes under an object, collected before anything is changed.
 *
 * Collected rather than walked, because both passes below mutate what they visit. `traverse`
 * recurses into `children` *after* the callback runs, so adding a wireframe overlay during the
 * walk means the overlay is visited too — and being a mesh itself, it gets an overlay of its own,
 * without end. Snapshotting first makes the mutation safe; filtering overlays out stops the
 * material pass from overwriting the lines it drew on the previous one.
 */
function drawableNodes(root: THREE.Object3D): (THREE.Mesh & { isMesh?: boolean })[] {
  const nodes: (THREE.Mesh & { isMesh?: boolean })[] = [];
  root.traverse((node) => {
    const mesh = node as THREE.Mesh & { isMesh?: boolean };
    if (mesh.isMesh && mesh.userData.overlay !== true) nodes.push(mesh);
  });
  return nodes;
}

export const Viewport = forwardRef<ViewportHandle, Props>(function Viewport(
  { document: model, resolveAsset, selectedMeshId, onSelect, onPick, onWarnings, className },
  ref,
) {
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<THREE.WebGLRenderer | null>(null);
  const scene = useRef<THREE.Scene | null>(null);
  const camera = useRef<THREE.PerspectiveCamera | null>(null);
  const controls = useRef<OrbitControls | null>(null);
  const meshes = useRef(new Map<string, Entry>());
  const textureCache = useRef(new Map<string, THREE.Texture>());
  const helpers = useRef<{ grid: THREE.GridHelper | null; axes: THREE.AxesHelper | null; outline: THREE.BoxHelper | null }>({
    grid: null, axes: null, outline: null,
  });
  const environment = useRef<THREE.Object3D | null>(null);
  // The materials the last pass built. Rebuilt on every revision, so without this each edit
  // leaks a material — and a shader material holds compiled GPU programs, not just an object.
  const builtMaterials = useRef<THREE.Material[]>([]);
  const frameRequest = useRef(0);
  const [failure, setFailure] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState('');

  // ---------------------------------------------------------------- the context

  useEffect(() => {
    const element = host.current;
    if (!element) return undefined;
    let context: THREE.WebGLRenderer;
    try {
      context = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    } catch (error) {
      // A machine with no WebGL is a machine where the rest of the panel still works — the
      // document, the statistics, the notes — so this reports rather than throws.
      setFailure(error instanceof Error ? error.message : 'WebGL is unavailable in this window.');
      return undefined;
    }
    context.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    context.outputColorSpace = THREE.SRGBColorSpace;
    context.toneMapping = THREE.ACESFilmicToneMapping;
    element.appendChild(context.domElement);
    context.domElement.style.display = 'block';
    context.domElement.style.width = '100%';
    context.domElement.style.height = '100%';
    renderer.current = context;

    const view = new THREE.Scene();
    scene.current = view;
    const lens = new THREE.PerspectiveCamera(45, 1, 0.01, 2000);
    lens.position.set(2.2, 1.6, 2.6);
    camera.current = lens;
    const orbit = new OrbitControls(lens, context.domElement);
    orbit.enableDamping = true;
    orbit.dampingFactor = 0.08;
    // A generated prop can come back at centimetre or at kilometre scale, so the usable zoom
    // range has to span both rather than assume the unit was what was asked for.
    orbit.minDistance = 0.01;
    orbit.maxDistance = 1000;
    controls.current = orbit;

    const resize = () => {
      const width = element.clientWidth || 1;
      const height = element.clientHeight || 1;
      context.setSize(width, height, false);
      lens.aspect = width / height;
      lens.updateProjectionMatrix();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);

    let active = true;
    const tick = () => {
      if (!active) return;
      frameRequest.current = requestAnimationFrame(tick);
      orbit.update();
      context.render(view, lens);
    };
    tick();

    return () => {
      active = false;
      cancelAnimationFrame(frameRequest.current);
      observer.disconnect();
      orbit.dispose();
      for (const entry of meshes.current.values()) disposeObject(entry.object);
      meshes.current.clear();
      for (const texture of textureCache.current.values()) texture.dispose();
      textureCache.current.clear();
      for (const material of builtMaterials.current) material.dispose();
      builtMaterials.current = [];
      if (environment.current) disposeEnvironment(environment.current);
      context.dispose();
      element.removeChild(context.domElement);
      renderer.current = null;
      scene.current = null;
      camera.current = null;
      controls.current = null;
    };
  }, []);

  // ---------------------------------------------------------------- geometry

  const meshKey = model.id + '|' + model.meshes.map((mesh) => `${mesh.id}:${mesh.assetId}`).join('|');
  const loading = loadedKey !== meshKey;

  useEffect(() => {
    const view = scene.current;
    if (!view) return undefined;
    let cancelled = false;

    const wanted = new Map(model.meshes.map((mesh) => [mesh.id, mesh]));
    for (const [id, entry] of meshes.current) {
      const mesh = wanted.get(id);
      if (!mesh || mesh.assetId !== entry.assetId) {
        view.remove(entry.object);
        disposeObject(entry.object);
        meshes.current.delete(id);
      }
    }

    const pending = model.meshes.filter((mesh) => !meshes.current.has(mesh.id));
    if (!pending.length) { setLoadedKey(meshKey); return undefined; }
    setFailure(null);

    void (async () => {
      for (const mesh of pending) {
        if (cancelled) return;
        let url: string | undefined;
        try {
          url = await modelAssetUrl(model.id, mesh.assetId);
          if (cancelled) return;
          const loaded = await loadGeometry(url, mesh.format);
          if (cancelled) { disposeObject(loaded.object); return; }
          loaded.object.name = mesh.id;
          loaded.object.userData.meshId = mesh.id;
          view.add(loaded.object);
          meshes.current.set(mesh.id, { object: loaded.object, assetId: mesh.assetId });
        } catch (error) {
          if (cancelled) return;
          // One unreadable asset must not take the others with it. A truncated bake is a normal
          // thing to find after a cancelled job, and the panel says so beside the mesh.
          console.error(`[model-studio] "${mesh.name}" could not be loaded:`, error);
          setFailure(`“${mesh.name}” could not be loaded: ${error instanceof Error ? error.message : 'unreadable geometry'}`);
        } finally {
          if (url) URL.revokeObjectURL(url);
        }
      }
      // Apply visibility, transforms and materials before framing the loaded scene.
      if (!cancelled) setLoadedKey(meshKey);
    })();

    return () => { cancelled = true; };
  }, [meshKey]);

  // ---------------------------------------------------------------- materials, transforms, helpers

  useEffect(() => {
    const view = scene.current;
    const context = renderer.current;
    if (!view || !context) return;

    context.toneMappingExposure = model.view.exposure;
    view.background = new THREE.Color(model.view.background).convertSRGBToLinear();

    if (environment.current) { view.remove(environment.current); disposeEnvironment(environment.current); }
    const lights = buildEnvironment(model.view.environment);
    view.add(lights);
    environment.current = lights;

    const override = overrideMaterial(model.view.frameMode);
    const overlay = overlaysWireframe(model.view.frameMode);
    const warnings: string[] = [];
    const built = new Map<string, THREE.Material>();
    const previous = builtMaterials.current;

    for (const mesh of model.meshes) {
      const entry = meshes.current.get(mesh.id);
      if (!entry) continue;
      entry.object.visible = mesh.visible;
      entry.object.position.set(mesh.position.x, mesh.position.y, mesh.position.z);
      entry.object.rotation.set(
        THREE.MathUtils.degToRad(mesh.rotation.x),
        THREE.MathUtils.degToRad(mesh.rotation.y),
        THREE.MathUtils.degToRad(mesh.rotation.z),
      );
      entry.object.scale.set(mesh.scale.x, mesh.scale.y, mesh.scale.z);

      let material: THREE.Material | null = override;
      if (!material && mesh.materialId) {
        const existing = built.get(mesh.materialId);
        if (existing) material = existing;
        else {
          const declared = model.materials.find((candidate) => candidate.id === mesh.materialId);
          if (declared) {
            const result = buildMaterial(model, declared, (textureId) => {
              const texture = model.textures.find((candidate) => candidate.id === textureId);
              return texture ? resolveAsset(texture.assetId) : null;
            }, textureCache.current);
            material = result.material;
            built.set(mesh.materialId, result.material);
            if (result.warning) warnings.push(`${declared.name}: ${result.warning}`);
          }
        }
      }

      for (const target of drawableNodes(entry.object)) {
        // `userData.native` keeps the material the file arrived with, so clearing a document
        // material returns the asset to how it was authored rather than to flat grey.
        if (target.userData.native === undefined) target.userData.native = target.material;
        target.material = material ?? (target.userData.native as THREE.Material);
        const surface = target.material as THREE.Material & { wireframe?: boolean };
        if (overlay && 'wireframe' in surface) surface.wireframe = false;
      }
    }

    // The shaded-wireframe overlay: a second pass over the same geometry rather than a flag, so
    // the surface underneath keeps its real material and the lines sit on top of it.
    for (const mesh of model.meshes) {
      const entry = meshes.current.get(mesh.id);
      if (!entry) continue;
      for (const target of drawableNodes(entry.object)) {
        const existing = target.children.find((child) => child.userData.overlay === true);
        if (overlay && !existing) {
          const lines = new THREE.Mesh(target.geometry, new THREE.MeshBasicMaterial({
            color: 0x8fd4ff, wireframe: true, transparent: true, opacity: 0.35, depthTest: true,
          }));
          lines.userData.overlay = true;
          target.add(lines);
        } else if (!overlay && existing) {
          ((existing as THREE.Mesh).material as THREE.Material | undefined)?.dispose();
          target.remove(existing);
        }
      }
    }

    for (const key of ['grid', 'axes'] as const) {
      const helper = helpers.current[key];
      if (helper) { view.remove(helper); helper.dispose(); helpers.current[key] = null; }
    }
    if (model.view.grid) {
      const grid = new THREE.GridHelper(10, 20, 0x4a5565, 0x2b323d);
      // A Z-up document's ground plane is XY, so the grid turns with it rather than slicing
      // through a model that is standing on it.
      if (model.upAxis === 'z') grid.rotation.x = Math.PI / 2;
      view.add(grid);
      helpers.current.grid = grid;
    }
    if (model.view.axes) {
      const axes = new THREE.AxesHelper(1);
      view.add(axes);
      helpers.current.axes = axes;
    }

    if (controls.current) controls.current.autoRotate = model.view.autoRotate;
    if (controls.current) controls.current.autoRotateSpeed = 1.4;

    // Released only after the new materials are assigned: disposing first would unbind a program
    // that a mesh is still pointing at for the rest of this tick.
    builtMaterials.current = [...built.values(), ...(override ? [override] : [])];
    for (const material of previous) material.dispose();

    onWarnings?.(warnings);
  }, [model, resolveAsset, onWarnings, meshKey, loadedKey]);

  useEffect(() => {
    // Texture cache keys include the blob URL. Release the GPU mirrors with the URL set.
    const cache = textureCache.current;
    return () => {
      for (const texture of cache.values()) texture.dispose();
      cache.clear();
    };
  }, [resolveAsset]);

  // ---------------------------------------------------------------- selection outline

  useEffect(() => {
    const view = scene.current;
    if (!view) return;
    if (helpers.current.outline) { view.remove(helpers.current.outline); helpers.current.outline.dispose(); helpers.current.outline = null; }
    if (!selectedMeshId) return;
    const entry = meshes.current.get(selectedMeshId);
    if (!entry) return;
    const outline = new THREE.BoxHelper(entry.object, 0xffc46b);
    view.add(outline);
    helpers.current.outline = outline;
  }, [selectedMeshId, meshKey, model.revision, loadedKey]);

  // ---------------------------------------------------------------- picking

  const pick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const context = renderer.current;
    const lens = camera.current;
    const view = scene.current;
    if (!context || !lens || !view) return;
    const bounds = context.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
    );
    const caster = new THREE.Raycaster();
    caster.setFromCamera(pointer, lens);
    const candidates = [...meshes.current.values()].filter((entry) => entry.object.visible).map((entry) => entry.object);
    const hit = caster.intersectObjects(candidates, true)[0];
    if (!hit) { onSelect(null); return; }
    let node: THREE.Object3D | null = hit.object;
    while (node && node.userData.meshId === undefined) node = node.parent;
    const meshId = node?.userData.meshId as string | undefined;
    if (!meshId) { onSelect(null); return; }
    onSelect(meshId);
    onPick?.(meshId, { x: hit.point.x, y: hit.point.y, z: hit.point.z });
  }, [onSelect, onPick]);

  // ---------------------------------------------------------------- the handle

  const frame = useCallback((meshId?: string) => {
    const lens = camera.current;
    const orbit = controls.current;
    if (!lens || !orbit) return;
    const box = new THREE.Box3();
    let seen = false;
    for (const [id, entry] of meshes.current) {
      if (meshId && id !== meshId) continue;
      if (!entry.object.visible) continue;
      const next = new THREE.Box3().setFromObject(entry.object);
      if (next.isEmpty()) continue;
      if (seen) box.union(next); else { box.copy(next); seen = true; }
    }
    if (!seen) { box.setFromCenterAndSize(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1)); }
    const { center, distance } = frameDistance(box, lens.fov);
    const direction = new THREE.Vector3().subVectors(lens.position, orbit.target).normalize();
    if (direction.lengthSq() < 1e-6) direction.set(0.6, 0.45, 0.7).normalize();
    orbit.target.copy(center);
    lens.position.copy(center.clone().addScaledVector(direction, distance));
    // Near and far follow the model's size, or a centimetre-scale prop z-fights and a
    // kilometre-scale one is clipped away.
    lens.near = Math.max(distance / 2000, 0.0005);
    lens.far = Math.max(distance * 50, 100);
    lens.updateProjectionMatrix();
    orbit.update();
  }, []);

  useImperativeHandle(ref, () => ({
    frameAll: () => frame(),
    frameMesh: (meshId: string) => frame(meshId),
    resetCamera: () => {
      const lens = camera.current;
      const orbit = controls.current;
      if (!lens || !orbit) return;
      orbit.target.set(0, 0, 0);
      lens.position.set(2.2, 1.6, 2.6);
      orbit.update();
      frame();
    },
    snapshot: () => {
      const context = renderer.current;
      const view = scene.current;
      const lens = camera.current;
      if (!context || !view || !lens) return null;
      context.render(view, lens);
      return context.domElement.toDataURL('image/png');
    },
  }), [frame]);

  // Frame once the first geometry has arrived, and not on every revision afterwards: re-framing
  // while someone is orbiting takes the camera away from where they put it.
  const framed = useRef('');
  useEffect(() => {
    if (!meshKey || loading || framed.current === meshKey) return;
    framed.current = meshKey;
    frame();
  }, [meshKey, loading, frame]);

  return (
    <div className={`relative overflow-hidden ${className ?? ''}`}>
      <div ref={host} className="absolute inset-0" onClick={pick} />
      {loading && (
        <div className="absolute left-2 top-2 rounded bg-black/60 px-2 py-1 text-[11px] text-white">Loading geometry…</div>
      )}
      {failure && (
        <div className="absolute inset-x-2 bottom-2 rounded bg-red-900/80 px-2 py-1 text-[11px] text-red-50">
          {failure}
          <button type="button" className="ml-2 underline" onClick={() => setFailure(null)}>Dismiss</button>
        </div>
      )}
      {!model.meshes.length && !failure && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-center text-xs text-neutral-400">
          <span className="max-w-[18rem]">
            No geometry yet. Import a mesh, or generate one from concept art.
          </span>
        </div>
      )}
    </div>
  );
});
