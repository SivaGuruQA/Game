import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

type BuildingCategory = 'small' | 'wide' | 'skyscraper';

interface ModelSpec {
  file: string;
  category: BuildingCategory;
}

const MODEL_SPECS: ModelSpec[] = [
  { file: 'small_buildingA.glb', category: 'small' },
  { file: 'small_buildingB.glb', category: 'small' },
  { file: 'small_buildingC.glb', category: 'small' },
  { file: 'small_buildingD.glb', category: 'small' },
  { file: 'small_buildingE.glb', category: 'small' },
  { file: 'small_buildingF.glb', category: 'small' },
  { file: 'low_wideA.glb', category: 'wide' },
  { file: 'low_wideB.glb', category: 'wide' },
  { file: 'skyscraperA.glb', category: 'skyscraper' },
  { file: 'skyscraperB.glb', category: 'skyscraper' },
  { file: 'skyscraperC.glb', category: 'skyscraper' },
  { file: 'skyscraperD.glb', category: 'skyscraper' },
  { file: 'skyscraperE.glb', category: 'skyscraper' },
  { file: 'skyscraperF.glb', category: 'skyscraper' },
];

interface RouteBuildingProfile {
  categories: BuildingCategory[];
  /** Inner building-wall X distance from road center (null = keep side open) */
  leftSetback: number | null;
  rightSetback: number | null;
  spacing: number;
  pairsCount: number;
  scale: number;
  cyber: boolean;
}

const ROUTE_PROFILES: Record<string, RouteBuildingProfile> = {
  'cyber-chennai': {
    categories: ['skyscraper', 'skyscraper', 'wide'],
    leftSetback: 21.5,
    rightSetback: 13.5,
    spacing: 18,
    pairsCount: 14,
    scale: 9.5,
    cyber: true,
  },
  'anna-salai': {
    categories: ['skyscraper', 'small', 'wide'],
    leftSetback: 21.5,
    rightSetback: 14.5,
    spacing: 17,
    pairsCount: 14,
    scale: 8.5,
    cyber: false,
  },
  marina: {
    categories: ['small', 'small', 'wide'],
    leftSetback: 13.5,
    rightSetback: null,
    spacing: 16,
    pairsCount: 15,
    scale: 8.5,
    cyber: false,
  },
  omr: {
    categories: ['skyscraper', 'skyscraper', 'wide'],
    leftSetback: 13.5,
    rightSetback: 13.5,
    spacing: 18,
    pairsCount: 14,
    scale: 9.0,
    cyber: false,
  },
  tnagar: {
    categories: ['small', 'small', 'wide'],
    leftSetback: 12.5,
    rightSetback: 12.5,
    spacing: 15,
    pairsCount: 16,
    scale: 8.2,
    cyber: false,
  },
};

interface LoadedTemplate {
  scene: THREE.Object3D;
  category: BuildingCategory;
  unitHalfDepthX: number;
  unitMinY: number;
}

interface BuildingMeshRef {
  mesh: THREE.Mesh;
  normal: THREE.Material | THREE.Material[];
  cyber: THREE.Material | THREE.Material[];
  night: THREE.Material | THREE.Material[];
}

export class BuildingManager {
  private readonly scene: THREE.Scene;
  private readonly loader = new GLTFLoader();
  private readonly templates: LoadedTemplate[] = [];
  private activeBuildings: THREE.Object3D[] = [];
  private meshRefs: BuildingMeshRef[] = [];

  private readonly cyberCyanCache = new Map<THREE.Material, THREE.Material>();
  private readonly cyberPinkCache = new Map<THREE.Material, THREE.Material>();
  private readonly nightCache = new Map<THREE.Material, THREE.Material>();

  private currentRouteId: string;
  private nightMode = false;
  private poolLength = 240;
  private isReady = false;
  private readonly basePath: string;

  constructor(
    scene: THREE.Scene,
    initialRouteId = 'cyber-chennai',
    basePath = '/models/buildings'
  ) {
    this.scene = scene;
    this.currentRouteId = initialRouteId;
    this.basePath = basePath;
  }

  public async init(): Promise<void> {
    const results = await Promise.allSettled(
      MODEL_SPECS.map((spec) => this.loader.loadAsync(`${this.basePath}/${spec.file}`))
    );

    results.forEach((result, idx) => {
      if (result.status === 'rejected') {
        console.warn(`Skipped missing building model: ${MODEL_SPECS[idx].file}`, result.reason);
        return;
      }

      const model = result.value.scene;
      model.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        child.castShadow = false;
        child.receiveShadow = false;
      });

      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      const unitHalfDepthX = Math.max(0.4, (box.max.z - box.min.z) * 0.5);
      const unitMinY = Number.isFinite(box.min.y) ? box.min.y : 0;

      this.templates.push({
        scene: model,
        category: MODEL_SPECS[idx].category,
        unitHalfDepthX,
        unitMinY,
      });
    });

    if (this.templates.length === 0) {
      console.error(`No building .glb files loaded from ${this.basePath}/`);
      return;
    }

    this.isReady = true;
    this.rebuildForRoute();
  }

  public setRoute(routeId: string): void {
    if (this.currentRouteId === routeId && this.activeBuildings.length > 0) return;
    this.currentRouteId = routeId;
    if (this.isReady) {
      this.rebuildForRoute();
    }
  }

  public setNightMode(enabled: boolean): void {
    if (this.nightMode === enabled) return;
    this.nightMode = enabled;
    this.applyActiveMaterials();
  }

  private getProfile(): RouteBuildingProfile {
    return ROUTE_PROFILES[this.currentRouteId] ?? ROUTE_PROFILES['anna-salai'];
  }

  private clearActivePool(): void {
    for (const b of this.activeBuildings) {
      this.scene.remove(b);
    }
    this.activeBuildings = [];
    this.meshRefs = [];
  }

  private rebuildForRoute(): void {
    this.clearActivePool();

    const profile = this.getProfile();
    this.poolLength = profile.pairsCount * profile.spacing;

    for (let i = 0; i < profile.pairsCount; i++) {
      const z = -i * profile.spacing + 12;

      if (profile.leftSetback !== null) {
        const tpl = this.pickTemplate(profile.categories);
        const left = tpl.scene.clone(true);
        left.scale.setScalar(profile.scale);
        const x = -(profile.leftSetback + tpl.unitHalfDepthX * profile.scale);
        left.position.set(x, -tpl.unitMinY * profile.scale, z);
        left.rotation.y = -Math.PI / 2;
        this.registerBuilding(left, i % 2 === 0);
      }

      if (profile.rightSetback !== null) {
        const tpl = this.pickTemplate(profile.categories);
        const right = tpl.scene.clone(true);
        right.scale.setScalar(profile.scale);
        const x = profile.rightSetback + tpl.unitHalfDepthX * profile.scale;
        right.position.set(x, -tpl.unitMinY * profile.scale, z);
        right.rotation.y = Math.PI / 2;
        this.registerBuilding(right, i % 2 !== 0);
      }
    }

    this.applyActiveMaterials();
  }

  private pickTemplate(preferredCategories: BuildingCategory[]): LoadedTemplate {
    const wanted = preferredCategories[Math.floor(Math.random() * preferredCategories.length)];
    const matches = this.templates.filter((t) => t.category === wanted);
    const pool = matches.length > 0 ? matches : this.templates;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  private registerBuilding(building: THREE.Object3D, useCyanVariant: boolean): void {
    building.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const normal = child.material;
      const cyber = this.mapMaterialSet(normal, (m) => this.getCyberMaterial(m, useCyanVariant));
      const night = this.mapMaterialSet(normal, (m) => this.getNightMaterial(m));
      this.meshRefs.push({ mesh: child, normal, cyber, night });
    });

    this.scene.add(building);
    this.activeBuildings.push(building);
  }

  private applyActiveMaterials(): void {
    const isCyber = this.getProfile().cyber;
    for (const ref of this.meshRefs) {
      if (isCyber) ref.mesh.material = ref.cyber;
      else if (this.nightMode) ref.mesh.material = ref.night;
      else ref.mesh.material = ref.normal;
    }
  }

  private mapMaterialSet(
    mat: THREE.Material | THREE.Material[],
    mapper: (m: THREE.Material) => THREE.Material
  ): THREE.Material | THREE.Material[] {
    return Array.isArray(mat) ? mat.map(mapper) : mapper(mat);
  }

  private getCyberMaterial(mat: THREE.Material, cyanPrimary: boolean): THREE.Material {
    const cache = cyanPrimary ? this.cyberCyanCache : this.cyberPinkCache;
    const cached = cache.get(mat);
    if (cached) return cached;

    if (!(mat instanceof THREE.MeshStandardMaterial)) {
      cache.set(mat, mat);
      return mat;
    }

    const m = mat.clone();
    const name = m.name.toLowerCase();

    if (name.includes('window')) {
      const hex = cyanPrimary ? 0x22d3ee : 0xff2a85;
      m.color.setHex(hex);
      m.emissive.setHex(hex);
      m.emissiveIntensity = 1.15;
    } else if (name.includes('trim')) {
      const hex = cyanPrimary ? 0xec4899 : 0x22d3ee;
      m.color.setHex(hex);
      m.emissive.setHex(hex);
      m.emissiveIntensity = 0.85;
    } else if (name.includes('border') || name.includes('roof')) {
      m.color.setHex(0x161b33);
      m.roughness = 0.55;
      m.metalness = 0.45;
    } else {
      m.color.setHex(cyanPrimary ? 0x0b1024 : 0x160a28);
      m.roughness = 0.45;
      m.metalness = 0.5;
    }

    cache.set(mat, m);
    return m;
  }

  private getNightMaterial(mat: THREE.Material): THREE.Material {
    const cached = this.nightCache.get(mat);
    if (cached) return cached;

    if (!(mat instanceof THREE.MeshStandardMaterial)) {
      this.nightCache.set(mat, mat);
      return mat;
    }

    const m = mat.clone();
    const name = m.name.toLowerCase();

    if (name.includes('window')) {
      m.color.setHex(0xfef08a);
      m.emissive.setHex(0xf59e0b);
      m.emissiveIntensity = 0.85;
    } else {
      m.color.multiplyScalar(0.55);
    }

    this.nightCache.set(mat, m);
    return m;
  }

  public updateScrollingWorld(speed: number, delta: number, despawnZ = 24): void {
    if (!this.isReady) return;

    for (const building of this.activeBuildings) {
      building.position.z += speed * delta;
      if (building.position.z > despawnZ) {
        building.position.z -= this.poolLength;
      }
    }
  }
}