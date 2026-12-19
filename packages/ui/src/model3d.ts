import type { Item, ItemState, ModelAsset, Project } from "@moshion/engine";
import type * as THREE from "three";
import { placeItem, uid } from "@moshion/engine";
import { readMedia, writeMedia } from "./disk";
import { mediaBlob, putMediaBlob } from "./media";
import { useStore } from "./store";

export const MAX_MODEL_BYTES = 10 * 1024 * 1024;
export const MODEL_CANVAS_SCALE = 1.5;
const MODEL_EXT = /\.(fbx|gltf|glb)$/i;
const MODEL_CAMERA_DISTANCE = 10;

type ModelTemplate = { object: THREE.Object3D; aspect: number; bounds: THREE.Box3 };
type ThreeRuntime = typeof import("three");
export type ModelViewport = {
  canvas: HTMLCanvasElement;
  render(item: Item, state: ItemState, pixelRatio?: number, showBounds?: boolean): void;
  scaleDragAt(clientX: number, clientY: number): { directionX: number; directionY: number; radius: number } | null;
  dispose(): void;
};

const templates = new Map<string, Promise<ModelTemplate>>();

function extension(name: string) {
  return name.slice(name.lastIndexOf(".") + 1).toLowerCase();
}

export function pickModelFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = /Android/i.test(navigator.userAgent) ? "*/*" : ".fbx,.gltf,.glb,.bin,image/*,.tga,.dds";
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.click();
  });
}

async function parseModel(runtime: ThreeRuntime, files: { name: string; blob: Blob }[], format: ModelAsset["format"]): Promise<THREE.Object3D> {
  const manager = new runtime.LoadingManager();
  const resources = new Map<string, string>();
  const objectURLs = new Set<string>();
  for (const file of files) {
    const url = URL.createObjectURL(file.blob);
    objectURLs.add(url);
    resources.set(file.name.toLowerCase(), url);
    resources.set(file.name.split(/[\\/]/).pop()!.toLowerCase(), url);
  }
  const releaseURLs = () => { for (const url of objectURLs) URL.revokeObjectURL(url); objectURLs.clear(); };
  manager.onLoad = releaseURLs;
  manager.setURLModifier((url) => {
    if (/^(data:|blob:)/i.test(url)) return url;
    const name = decodeURIComponent(url.split(/[?#]/, 1)[0]).split(/[\\/]/).pop()?.toLowerCase();
    const resource = name ? resources.get(name) : undefined;
    if (!resource) throw new Error(`Missing model resource: ${name ?? url}. Select the model and its referenced files together.`);
    return resource;
  });

  try {
    if (format === "fbx") {
      const { FBXLoader } = await import("three/addons/loaders/FBXLoader.js");
      const file = files.find((f) => extension(f.name) === "fbx");
      if (!file) throw new Error("The FBX model file is missing.");
      return new FBXLoader(manager).parse(await file.blob.arrayBuffer(), "");
    }
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    const file = files.find((f) => extension(f.name) === format);
    if (!file) throw new Error(`The ${format.toUpperCase()} model file is missing.`);
    const data = await file.blob.arrayBuffer();
    return await new Promise<THREE.Object3D>((resolve, reject) => {
      new GLTFLoader(manager).parse(data, "", (gltf) => resolve(gltf.scene), reject);
    });
  } catch (error) {
    releaseURLs();
    throw error;
  }
}

async function loadFiles(model: ModelAsset): Promise<{ name: string; blob: Blob }[]> {
  const files = await Promise.all(model.files.map(async (file) => {
    const blob = await mediaBlob(file.id) ?? await readMedia(file.id, file.type);
    if (!blob) throw new Error(`Could not read ${file.name} from this project.`);
    return { name: file.name, blob };
  }));
  return files;
}

function describeModel(runtime: ThreeRuntime, object: THREE.Object3D): ModelTemplate {
  object.updateMatrixWorld(true);
  const bounds = new runtime.Box3().setFromObject(object, true);
  const size = bounds.getSize(new runtime.Vector3());
  const aspect = size.y > 1e-6 ? size.x / size.y : 1;
  if (!Number.isFinite(aspect) || (!size.x && !size.y && !size.z)) throw new Error("The selected file contains no renderable 3D geometry.");
  return { object, aspect: Math.min(3, Math.max(0.33, aspect)), bounds };
}

function templateKey(model: ModelAsset) {
  return `${model.format}:${model.files.map((file) => file.id).join("|")}`;
}

async function modelTemplate(model: ModelAsset): Promise<ModelTemplate> {
  const key = templateKey(model);
  let cached = templates.get(key);
  if (!cached) {
    cached = (async () => {
      const [runtime, files] = await Promise.all([import("three"), loadFiles(model)]);
      const object = await parseModel(runtime, files, model.format);
      return describeModel(runtime, object);
    })();
    templates.set(key, cached);
    cached.catch(() => templates.delete(key));
  }
  return cached;
}

async function inspectPickedModel(files: File[], format: ModelAsset["format"]) {
  const runtime = await import("three");
  return describeModel(runtime, await parseModel(runtime, files.map((file) => ({ name: file.name, blob: file })), format));
}

export async function createModelViewport(canvas: HTMLCanvasElement, model: ModelAsset): Promise<ModelViewport> {
  const [runtime, template, skeletonUtils] = await Promise.all([
    import("three"),
    modelTemplate(model),
    import("three/addons/utils/SkeletonUtils.js"),
  ]);
  const renderer = new runtime.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
  renderer.setClearColor(0x000000, 0);
  const scene = new runtime.Scene();
  scene.add(new runtime.AmbientLight(0xffffff, 1.8));
  const keyLight = new runtime.DirectionalLight(0xffffff, 2.2);
  keyLight.position.set(-3, 5, 7);
  scene.add(keyLight);

  const object = skeletonUtils.clone(template.object);
  const bounds = template.bounds.clone();
  const size = bounds.getSize(new runtime.Vector3());
  const center = bounds.getCenter(new runtime.Vector3());
  const diameter = Math.max(size.length(), 1e-3);
  const root = new runtime.Group();
  const centered = new runtime.Group();
  centered.position.copy(center).multiplyScalar(-1);
  centered.add(object);
  root.add(centered);
  const cageSide = Math.max(size.x, size.y, size.z, 1e-3) * 0.02;
  const cageGeometry = new runtime.EdgesGeometry(new runtime.BoxGeometry(
    Math.max(size.x, cageSide),
    Math.max(size.y, cageSide),
    Math.max(size.z, cageSide),
  ));
  const cageSize = [Math.max(size.x, cageSide), Math.max(size.y, cageSide), Math.max(size.z, cageSide)] as const;
  const cageCorners = Array.from({ length: 8 }, (_, index) => new runtime.Vector3(
    index & 1 ? cageSize[0] / 2 : -cageSize[0] / 2,
    index & 2 ? cageSize[1] / 2 : -cageSize[1] / 2,
    index & 4 ? cageSize[2] / 2 : -cageSize[2] / 2,
  ));
  const cageEdgeIndices: [number, number][] = [];
  for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) if (!(i & bit)) cageEdgeIndices.push([i, i | bit]);
  let projectedEdges: [{ x: number; y: number }, { x: number; y: number }][] = [];
  const cageMaterial = new runtime.LineBasicMaterial({ color: 0x3e63dd, transparent: true, opacity: 0.9, depthTest: false });
  const cage = new runtime.LineSegments(cageGeometry, cageMaterial);
  cage.renderOrder = 10;
  cage.frustumCulled = false;
  cage.visible = false;
  root.add(cage);
  scene.add(root);

  const camera = new runtime.PerspectiveCamera(20, 1, 0.01, 1000);
  camera.position.set(0, 0, MODEL_CAMERA_DISTANCE);
  camera.lookAt(0, 0, 0);
  let lastWidth = 0, lastHeight = 0, lastRatio = 0;
  return {
    canvas,
    render(item, state, pixelRatio = 1, showBounds = false) {
      const ratio = Math.min(4, Math.max(0.5, pixelRatio));
      const width = Math.max(1, item.w), height = Math.max(1, item.h);
      if (width !== lastWidth || height !== lastHeight || ratio !== lastRatio) {
        renderer.setPixelRatio(ratio);
        renderer.setSize(Math.ceil(width * MODEL_CANVAS_SCALE), Math.ceil(height * MODEL_CANVAS_SCALE), false);
        lastWidth = width; lastHeight = height; lastRatio = ratio;
      }
      camera.aspect = width / height;
      camera.fov = 2 * Math.atan((height * MODEL_CANVAS_SCALE) / 2800) * 180 / Math.PI;
      camera.updateProjectionMatrix();
      // Keep the model inside its item bounds; the larger canvas provides overscan for rotation.
      const halfViewHeight = MODEL_CAMERA_DISTANCE * Math.tan(camera.fov * Math.PI / 360);
      const fitDiameter = 2 * Math.min(halfViewHeight, halfViewHeight * camera.aspect) * (0.8 / MODEL_CANVAS_SCALE);
      const fitScale = fitDiameter / diameter;
      root.scale.setScalar(fitScale);
      const radians = Math.PI / 180;
      root.rotation.set(-state.rx * radians, state.ry * radians, -state.rz * radians, "XYZ");
      root.position.z = 0;
      cage.visible = showBounds;
      root.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
      const points = cageCorners.map((corner) => {
        const point = corner.clone().applyMatrix4(root.matrixWorld).project(camera);
        return { x: (point.x + 1) * width * MODEL_CANVAS_SCALE / 2, y: (1 - point.y) * height * MODEL_CANVAS_SCALE / 2 };
      });
      projectedEdges = cageEdgeIndices.map(([a, b]) => [points[a], points[b]]);
      renderer.render(scene, camera);
    },
    scaleDragAt(clientX, clientY) {
      if (!projectedEdges.length || !lastWidth || !lastHeight) return null;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const localWidth = lastWidth * MODEL_CANVAS_SCALE, localHeight = lastHeight * MODEL_CANVAS_SCALE;
      const scaleX = rect.width / localWidth, scaleY = rect.height / localHeight;
      const pointerX = (clientX - rect.left) / scaleX, pointerY = (clientY - rect.top) / scaleY;
      let nearest: { x: number; y: number; distance: number } | null = null;
      for (const [a, b] of projectedEdges) {
        const dx = b.x - a.x, dy = b.y - a.y;
        const length2 = dx * dx + dy * dy;
        const t = length2 ? Math.max(0, Math.min(1, ((pointerX - a.x) * dx + (pointerY - a.y) * dy) / length2)) : 0;
        const x = a.x + dx * t, y = a.y + dy * t;
        const distance = Math.hypot((pointerX - x) * scaleX, (pointerY - y) * scaleY);
        if (!nearest || distance < nearest.distance) nearest = { x, y, distance };
      }
      if (!nearest || nearest.distance > 12) return null;
      const radiusX = (nearest.x - localWidth / 2) * scaleX;
      const radiusY = (nearest.y - localHeight / 2) * scaleY;
      const radius = Math.hypot(radiusX, radiusY);
      if (radius < 12) return null;
      return { directionX: radiusX / radius, directionY: radiusY / radius, radius };
    },
    dispose() {
      renderer.dispose();
      cageGeometry.dispose();
      cageMaterial.dispose();
    },
  };
}

export async function import3DModel(filesFromPicker?: File[]) {
  const files = filesFromPicker ?? await pickModelFiles();
  if (!files.length) return;
  const { toast } = useStore.getState();
  const models = files.filter((file) => MODEL_EXT.test(file.name));
  if (models.length !== 1) {
    toast(models.length ? "Select one 3D model at a time, plus any files it references" : "Choose an FBX, glTF or GLB model");
    return;
  }
  const totalBytes = files.reduce((total, file) => total + file.size, 0);
  if (totalBytes > MAX_MODEL_BYTES) {
    toast(`3D model files must total 10 MB or less (selected ${Math.ceil(totalBytes / 1024 / 1024)} MB)`);
    return;
  }
  const seen = new Set<string>();
  for (const file of files) {
    const key = file.name.split(/[\\/]/).pop()!.toLowerCase();
    if (seen.has(key)) {
      toast(`Two selected files share the name "${key}" and cannot be resolved safely`);
      return;
    }
    seen.add(key);
  }
  const main = models[0];
  const format = extension(main.name) as ModelAsset["format"];
  const model: ModelAsset = {
    format,
    files: files.map((file) => ({ id: uid("model"), name: file.name, type: file.type || "application/octet-stream" })),
  };
  try {
    const template = await inspectPickedModel(files, format);
    await Promise.all(files.map(async (file, index) => {
      await putMediaBlob(model.files[index].id, file);
      await writeMedia(model.files[index].id, file);
    }));
    templates.set(templateKey(model), Promise.resolve(template));
    const { project, t, edit, select } = useStore.getState();
    const start = Math.max(0, Math.min(t, project.duration));
    const width = Math.round(420 * Math.sqrt(template.aspect));
    const height = Math.round(420 / Math.sqrt(template.aspect));
    let id = "";
    edit((draft: Project) => {
      const { trackId, lane } = placeItem(draft, "video", start, start + 3,
        draft.items.find((item) => item.id === useStore.getState().selected)?.trackId, () => uid("V"));
      id = uid("item");
      draft.items.push({
        id, name: main.name.replace(/\.[^.]+$/, ""), kind: "model", trackId, lane, start, end: start + 3,
        w: width, h: height, fill: "transparent", tint: "--blue", keys: {}, src: model.files[files.indexOf(main)].id, model,
        base: { x: draft.width / 2, y: draft.height / 2, z: 0, rx: 0, ry: 0, rz: 0, scale: 1, opacity: 1 },
      });
    });
    select(id);
    toast(`${main.name} imported · up to 10 MB · animate it with keyframes`);
  } catch (error) {
    toast(`Couldn't import ${main.name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
