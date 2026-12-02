/**
 * The 3D view of an IFC model with three.js (MIT). Loaded only with the Model view.
 * DESIGN.md "Viewer": the selected element turns white with a box outline, a clash point is a
 * red sphere drawn on top, the camera flies to a selection in 450 ms.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { IfcModel } from "./ifcModel";

/** Element colours by class, from the T3 Lattice system palette; everything else is neutral. */
const CLASS_COLOR: Record<string, string> = {
  IfcWall: "#D8D2C8", IfcWallStandardCase: "#D8D2C8", IfcCurtainWall: "#D8D2C8", IfcDoor: "#D8D2C8", IfcWindow: "#D8D2C8", IfcSlab: "#D8D2C8", IfcRoof: "#D8D2C8", IfcStair: "#D8D2C8",
  IfcColumn: "#7B7EE6", IfcBeam: "#7B7EE6", IfcMember: "#7B7EE6", IfcFooting: "#7B7EE6", IfcPile: "#7B7EE6", IfcPlate: "#7B7EE6",
  IfcDuctSegment: "#4E8EF7", IfcDuctFitting: "#4E8EF7", IfcPipeSegment: "#4E8EF7", IfcPipeFitting: "#4E8EF7", IfcFlowTerminal: "#4E8EF7",
};
const NEUTRAL = "#8B8B94";
const SELECTED = "#FFFFFF";
const CLASH_RED = "#F0503F";
const CAMERA_MS = 250;

export interface PickInfo {
  expressID: number;
}

export class IfcScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly byElement = new Map<number, THREE.Mesh[]>();
  private readonly base = new Map<THREE.Mesh, THREE.MeshLambertMaterial>();
  private readonly selectedMat = new THREE.MeshLambertMaterial({ color: SELECTED, emissive: new THREE.Color("#3A3A40") });
  private readonly ghost = new Map<THREE.MeshLambertMaterial, THREE.MeshLambertMaterial>();
  private readonly boxHelper: THREE.Box3Helper;
  private readonly marker: THREE.Mesh;
  private selected: number[] = [];
  private frame = 0;
  private flight?: { from: [THREE.Vector3, THREE.Vector3]; to: [THREE.Vector3, THREE.Vector3]; t0: number };
  private readonly resize: ResizeObserver;
  private readonly bounds = new THREE.Box3();
  private down?: { x: number; y: number };

  constructor(private readonly host: HTMLElement, model: IfcModel, private readonly onPick: (expressID: number | undefined) => void) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor("#0A0A0A");
    host.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.05, 5000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    // Draw on demand: orbit, pan and zoom ask for a frame; an idle view costs nothing.
    this.controls.addEventListener("change", this.invalidate);
    this.scene.add(new THREE.HemisphereLight("#ffffff", "#3A3A40", 1.6));
    const sun = new THREE.DirectionalLight("#ffffff", 1.4);
    sun.position.set(0.6, 1, 0.4);
    this.scene.add(sun);

    for (const part of model.meshes()) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(part.positions, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(part.normals, 3));
      g.setIndex(new THREE.BufferAttribute(part.indices, 1));
      g.applyMatrix4(new THREE.Matrix4().fromArray(part.matrix));
      const cls = model.typeOf(part.expressID);
      const mat = new THREE.MeshLambertMaterial({ color: CLASS_COLOR[cls] ?? NEUTRAL, transparent: part.color[3] < 1, opacity: Math.max(0.3, part.color[3]) });
      const mesh = new THREE.Mesh(g, mat);
      mesh.userData.expressID = part.expressID;
      this.base.set(mesh, mat);
      this.scene.add(mesh);
      const list = this.byElement.get(part.expressID) ?? [];
      list.push(mesh);
      this.byElement.set(part.expressID, list);
    }
    this.bounds.setFromObject(this.scene);
    this.boxHelper = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(SELECTED));
    this.boxHelper.visible = false;
    this.scene.add(this.boxHelper);
    this.marker = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({ color: CLASH_RED, depthTest: false, transparent: true, opacity: 0.9 }));
    this.marker.renderOrder = 10;
    this.marker.visible = false;
    this.scene.add(this.marker);

    this.renderer.domElement.addEventListener("pointerdown", this.onDown);
    this.renderer.domElement.addEventListener("pointerup", this.onUp);
    // A hidden view (kept mounted while another shows) has no size: keep the last one, no redraw.
    this.resize = new ResizeObserver(() => {
      if (this.host.clientWidth && this.host.clientHeight) this.fitSize();
    });
    this.resize.observe(host);
    this.fitSize();
    this.home(false);
    this.invalidate();
  }

  private fitSize(): void {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  /** Asks for one frame; the frame asks for the next only while the camera is still moving. */
  private invalidate = () => {
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  };

  private tick = () => {
    this.frame = 0;
    if (this.flight) {
      const t = Math.min(1, (performance.now() - this.flight.t0) / CAMERA_MS);
      // cubic-bezier(0.77, 0, 0.175, 1) is close to an ease-in-out cubic.
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      this.camera.position.lerpVectors(this.flight.from[0], this.flight.to[0], e);
      this.controls.target.lerpVectors(this.flight.from[1], this.flight.to[1], e);
      if (t >= 1) this.flight = undefined;
    }
    // update() is true while damping still moves the camera.
    const moving = this.controls.update();
    this.renderer.render(this.scene, this.camera);
    if (this.flight || moving) this.invalidate();
  };

  private onDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY };
  };

  /** A click (not a drag) picks the element under the pointer. */
  private onUp = (e: PointerEvent) => {
    if (!this.down || Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 4) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = ray.intersectObjects([...this.base.keys()], false)[0];
    this.onPick(hit ? (hit.object.userData.expressID as number) : undefined);
  };

  private fly(box: THREE.Box3, animate = true): void {
    const center = box.getCenter(new THREE.Vector3());
    const size = Math.max(0.5, box.getSize(new THREE.Vector3()).length());
    const dist = size / (2 * Math.tan((this.camera.fov * Math.PI) / 360)) * 1.1;
    const dir = new THREE.Vector3(1, 0.8, 1.2).normalize();
    const to: [THREE.Vector3, THREE.Vector3] = [center.clone().add(dir.multiplyScalar(dist)), center];
    if (!animate) {
      this.camera.position.copy(to[0]);
      this.controls.target.copy(to[1]);
      this.invalidate();
      return;
    }
    this.flight = { from: [this.camera.position.clone(), this.controls.target.clone()], to, t0: performance.now() };
    this.invalidate();
  }

  home(animate = true): void {
    if (!this.bounds.isEmpty()) this.fly(this.bounds, animate);
  }

  has(expressID: number): boolean {
    return this.byElement.has(expressID);
  }

  /** Selects elements: they turn white, the rest are ghosted, the camera flies to them. */
  select(ids: number[], opts: { fly?: boolean; point?: [number, number, number] } = {}): void {
    this.selected = ids.filter((i) => this.byElement.has(i));
    const on = new Set(this.selected);
    for (const [mesh, mat] of this.base) {
      const id = mesh.userData.expressID as number;
      if (on.has(id)) mesh.material = this.selectedMat;
      else if (on.size) {
        let g = this.ghost.get(mat);
        if (!g) {
          g = mat.clone();
          g.transparent = true;
          g.opacity = 0.18;
          g.depthWrite = false;
          this.ghost.set(mat, g);
        }
        mesh.material = g;
      } else mesh.material = mat;
    }
    const box = new THREE.Box3();
    for (const id of this.selected) for (const m of this.byElement.get(id) ?? []) box.expandByObject(m);
    this.boxHelper.box.copy(box);
    this.boxHelper.visible = !box.isEmpty();
    // A clash point (IFC coordinates, Z up) as a red sphere; web-ifc meshes are Y up.
    if (opts.point) {
      const [x, y, z] = opts.point;
      this.marker.position.set(x, z, -y);
      this.marker.scale.setScalar(Math.max(0.08, (box.isEmpty() ? this.bounds : box).getSize(new THREE.Vector3()).length() * 0.02));
      this.marker.visible = true;
    } else this.marker.visible = false;
    if (opts.fly !== false && !box.isEmpty()) this.fly(box);
    this.invalidate();
  }

  /** The canvas as a PNG data URL (for tests and "send to chat"). */
  snapshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL("image/png");
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.controls.removeEventListener("change", this.invalidate);
    this.resize.disconnect();
    this.controls.dispose();
    this.renderer.domElement.removeEventListener("pointerdown", this.onDown);
    this.renderer.domElement.removeEventListener("pointerup", this.onUp);
    for (const m of this.base.keys()) m.geometry.dispose();
    for (const m of this.base.values()) m.dispose();
    for (const m of this.ghost.values()) m.dispose();
    this.selectedMat.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
