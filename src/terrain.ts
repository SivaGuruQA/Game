import * as THREE from 'three';
import {
  RouteDefinition,
  ROAD_HALF_WIDTH,
  advanceLatLon,
  latLonToTile,
  metersPerTile,
} from './routes';

export type MapStyle = 'street' | 'satellite' | 'night';

interface FlyingCar {
  mesh: THREE.Group;
  speed: number;
  direction: 1 | -1;
  baseY: number;
  phase: number;
}

const MAP_TILE_URLS: Record<MapStyle, (z: number, x: number, y: number) => string> = {
  street: (z, x, y) => `https://a.basemaps.cartocdn.com/rastertiles/voyager/${z}/${x}/${y}@2x.png`,
  satellite: (z, x, y) =>
    `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
  night: (z, x, y) => `https://a.basemaps.cartocdn.com/dark_all/${z}/${x}/${y}@2x.png`,
};

export class ChennaiTerrain {
  private readonly scene: THREE.Scene;
  private readonly mapGroup = new THREE.Group();
  private readonly roadGroup = new THREE.Group();
  private readonly propGroup = new THREE.Group();
  private readonly staticRouteGroup = new THREE.Group();

  private readonly tileCache = new Map<string, THREE.Mesh>();
  private readonly textureLoader = new THREE.TextureLoader();

  private mapStyle: MapStyle = 'street';
  private route: RouteDefinition;
  private readonly zoom = 16;

  private readonly roadSegments: THREE.Group[] = [];
  private roadsideProps: THREE.Group[] = [];
  private readonly SEGMENT_LENGTH = 36;
  private readonly SEGMENT_COUNT = 7;
  private readonly PROP_SPACING = 20;
  private readonly PROP_COUNT = 12;

  private roadMat!: THREE.MeshStandardMaterial;
  private curbA!: THREE.MeshStandardMaterial;
  private curbB!: THREE.MeshStandardMaterial;
  private footpathMat!: THREE.MeshStandardMaterial;

  private elapsed = 0;
  private marinaOceanTex: THREE.CanvasTexture | null = null;
  private marinaSandTex: THREE.CanvasTexture | null = null;
  private marinaFoamMesh: THREE.Mesh | null = null;
  private lighthouseBeacons: THREE.Object3D[] = [];
  private metroTrain: THREE.Group | null = null;

  private flyingMetro: THREE.Group | null = null;
  private flyingCars: FlyingCar[] = [];
  private cyberGridTex: THREE.CanvasTexture | null = null;
  private holoSigns: THREE.Mesh[] = [];
  private readonly cyberBillboardCache = new Map<string, THREE.CanvasTexture>();

  private readonly asphaltTex: THREE.CanvasTexture;
  private readonly footpathTex: THREE.CanvasTexture;
  private readonly cyberAsphaltTex: THREE.CanvasTexture;
  private readonly cyberFootpathTex: THREE.CanvasTexture;

  constructor(scene: THREE.Scene, initialRoute: RouteDefinition) {
    this.scene = scene;
    this.route = initialRoute;
    this.textureLoader.setCrossOrigin('anonymous');

    this.asphaltTex = this.createAsphaltTexture();
    this.footpathTex = this.createFootpathTexture();
    this.cyberAsphaltTex = this.createCyberAsphaltTexture();
    this.cyberFootpathTex = this.createCyberFootpathTexture();

    this.scene.add(this.mapGroup);
    this.scene.add(this.roadGroup);
    this.scene.add(this.staticRouteGroup);
    this.scene.add(this.propGroup);

    this.buildRoadCorridor();
    this.rebuildRouteScenery();
  }

  public setRoute(route: RouteDefinition): void {
    this.route = route;
    this.clearTiles();
    this.rebuildRouteScenery();
    if (this.route.id !== 'cyber-chennai') {
      this.updateMapTiles(0);
    }
  }

  public cycleMapStyle(): MapStyle {
    const order: MapStyle[] = ['street', 'satellite', 'night'];
    this.mapStyle = order[(order.indexOf(this.mapStyle) + 1) % order.length];
    this.clearTiles();
    return this.mapStyle;
  }

  public getMapStyle(): MapStyle {
    return this.mapStyle;
  }

  private clearTiles(): void {
    for (const mesh of this.tileCache.values()) {
      this.mapGroup.remove(mesh);
      mesh.geometry.dispose();
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    this.tileCache.clear();
  }

  private createAsphaltTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#242b38';
    ctx.fillRect(0, 0, 256, 512);

    for (let i = 0; i < 6500; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 512;
      const shade = 26 + Math.floor(Math.random() * 34);
      ctx.fillStyle = `rgb(${shade}, ${shade + 4}, ${shade + 10})`;
      ctx.fillRect(x, y, 2, 2);
    }

    ctx.fillStyle = 'rgba(12, 16, 24, 0.24)';
    for (const laneCenter of [48, 128, 208]) {
      ctx.fillRect(laneCenter - 16, 0, 10, 512);
      ctx.fillRect(laneCenter + 6, 0, 10, 512);
    }

    ctx.fillStyle = '#facc15';
    ctx.fillRect(8, 0, 5, 512);
    ctx.fillRect(243, 0, 5, 512);

    ctx.fillStyle = '#f8fafc';
    for (let y = 16; y < 512; y += 64) {
      ctx.fillRect(86, y, 5, 32);
      ctx.fillRect(165, y, 5, 32);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 3);
    return tex;
  }

  private createCyberAsphaltTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#090b1a';
    ctx.fillRect(0, 0, 256, 512);

    ctx.fillStyle = 'rgba(34, 211, 238, 0.06)';
    ctx.fillRect(24, 0, 52, 512);
    ctx.fillRect(180, 0, 52, 512);
    ctx.fillStyle = 'rgba(236, 72, 153, 0.06)';
    ctx.fillRect(102, 0, 52, 512);

    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    for (let y = 0; y < 512; y += 64) {
      ctx.fillRect(0, y, 256, 2);
    }

    ctx.fillStyle = '#22d3ee';
    ctx.fillRect(6, 0, 6, 512);
    ctx.fillRect(244, 0, 6, 512);

    ctx.fillStyle = '#f472b6';
    for (let y = 12; y < 512; y += 64) {
      ctx.fillRect(86, y, 6, 36);
      ctx.fillRect(164, y, 6, 36);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 3);
    return tex;
  }

  private createFootpathTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(0, 0, 128, 256);

    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 2;
    for (let y = 0; y < 256; y += 32) {
      const offset = (y / 32) % 2 === 0 ? 0 : 16;
      for (let x = -16; x < 128; x += 32) {
        ctx.fillStyle = (x + y) % 64 === 0 ? '#cbd5e1' : '#94a3b8';
        ctx.fillRect(x + offset + 1, y + 1, 30, 30);
        ctx.strokeRect(x + offset, y, 32, 32);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 6);
    return tex;
  }

  private createCyberFootpathTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#11162b';
    ctx.fillRect(0, 0, 128, 256);

    ctx.strokeStyle = 'rgba(34, 211, 238, 0.35)';
    ctx.lineWidth = 2;
    for (let y = 0; y < 256; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(128, y);
      ctx.stroke();
    }
    for (let x = 0; x < 128; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 256);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 6);
    return tex;
  }

  private createCyberGridTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#070417';
    ctx.fillRect(0, 0, 256, 256);

    ctx.strokeStyle = 'rgba(168, 85, 247, 0.38)';
    ctx.lineWidth = 3;
    for (let i = 0; i <= 256; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 256);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(256, i);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(18, 24);
    return tex;
  }

  private getCyberBillboardTexture(label: string, hex: string): THREE.CanvasTexture {
    const key = `${label}_${hex}`;
    const existing = this.cyberBillboardCache.get(key);
    if (existing) return existing;

    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 192;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = 'rgba(9, 13, 31, 0.88)';
    ctx.fillRect(0, 0, 512, 192);

    ctx.strokeStyle = hex;
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, 496, 176);

    ctx.fillStyle = hex;
    ctx.font = 'bold 54px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 256, 98);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cyberBillboardCache.set(key, tex);
    return tex;
  }

  private createOceanTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, 256, 0);
    grad.addColorStop(0, '#38bdf8');
    grad.addColorStop(0.35, '#0284c7');
    grad.addColorStop(1, '#0369a1');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    for (let i = 0; i < 48; i++) {
      const x = Math.random() * 230;
      const y = Math.random() * 256;
      ctx.fillRect(x, y, 16 + Math.random() * 28, 3);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 10);
    return tex;
  }

  private createSandTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#e6c587';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 1200; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(180, 130, 60, 0.22)' : 'rgba(255, 245, 215, 0.28)';
      ctx.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 14);
    return tex;
  }

  private buildRoadCorridor(): void {
    this.roadMat = new THREE.MeshStandardMaterial({
      map: this.asphaltTex,
      roughness: 0.88,
      transparent: true,
      opacity: 0.8,
    });
    this.curbA = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.65 });
    this.curbB = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65 });
    this.footpathMat = new THREE.MeshStandardMaterial({
      map: this.footpathTex,
      roughness: 0.85,
    });

    for (let i = 0; i < this.SEGMENT_COUNT; i++) {
      const seg = new THREE.Group();

      const road = new THREE.Mesh(
        new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2, this.SEGMENT_LENGTH),
        this.roadMat
      );
      road.rotation.x = -Math.PI / 2;
      road.position.y = 0.05;
      road.receiveShadow = true;
      seg.add(road);

      for (const side of [-1, 1]) {
        const curbX = side * (ROAD_HALF_WIDTH + 0.35);
        for (let c = 0; c < 6; c++) {
          const curb = new THREE.Mesh(
            new THREE.BoxGeometry(0.7, 0.36, this.SEGMENT_LENGTH / 6),
            c % 2 === 0 ? this.curbA : this.curbB
          );
          curb.position.set(
            curbX,
            0.18,
            -this.SEGMENT_LENGTH / 2 + (c + 0.5) * (this.SEGMENT_LENGTH / 6)
          );
          seg.add(curb);
        }

        const footpath = new THREE.Mesh(
          new THREE.BoxGeometry(3.4, 0.28, this.SEGMENT_LENGTH),
          this.footpathMat
        );
        footpath.position.set(side * (ROAD_HALF_WIDTH + 2.4), 0.14, 0);
        footpath.receiveShadow = true;
        seg.add(footpath);
      }

      seg.position.z = -i * this.SEGMENT_LENGTH + 18;
      this.roadSegments.push(seg);
      this.roadGroup.add(seg);
    }
  }

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
  }

  private createPalmTree(): THREE.Group {
    const palm = new THREE.Group();
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x7c4a21, roughness: 0.9 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.75 });

    for (let s = 0; s < 3; s++) {
      const seg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16 - s * 0.02, 0.22 - s * 0.02, 2.2, 6),
        trunkMat
      );
      seg.position.set(s * 0.18, 1.1 + s * 2.0, 0);
      seg.rotation.z = -0.09 * (s + 1);
      palm.add(seg);
    }

    const crownX = 0.52;
    const crownY = 6.2;
    for (let f = 0; f < 6; f++) {
      const angle = (f / 6) * Math.PI * 2;
      const frond = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.1, 2.5), leafMat);
      frond.position.set(crownX + Math.sin(angle) * 1.1, crownY - 0.15, Math.cos(angle) * 1.1);
      frond.rotation.y = angle;
      frond.rotation.x = 0.35;
      palm.add(frond);
    }

    return palm;
  }

  private createMarinaLighthouse(): THREE.Group {
    const lh = new THREE.Group();
    const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.55 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6 });

    for (let i = 0; i < 7; i++) {
      const band = new THREE.Mesh(
        new THREE.CylinderGeometry(1.75 - i * 0.08, 1.85 - i * 0.08, 3.0, 12),
        i % 2 === 0 ? whiteMat : redMat
      );
      band.position.y = 1.5 + i * 3.0;
      band.castShadow = true;
      lh.add(band);
    }

    const deck = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.6, 0.7, 12), darkMat);
    deck.position.y = 21.35;
    lh.add(deck);

    const glass = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.1, 1.9, 12),
      new THREE.MeshBasicMaterial({ color: 0xfef08a })
    );
    glass.position.y = 22.6;
    lh.add(glass);

    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.3, 1.4, 12), redMat);
    cap.position.y = 24.2;
    lh.add(cap);

    const beaconPivot = new THREE.Group();
    beaconPivot.position.y = 22.6;
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const beam = new THREE.Mesh(new THREE.ConeGeometry(2.6, 16, 12, 1, true), beamMat);
    beam.rotation.z = Math.PI / 2;
    beam.position.x = 8;
    beaconPivot.add(beam);
    lh.add(beaconPivot);
    this.lighthouseBeacons.push(beaconPivot);

    return lh;
  }

  private createMetroTrain(): THREE.Group {
    const train = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.4, roughness: 0.35 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4 });
    const winMat = new THREE.MeshBasicMaterial({ color: 0xbae6fd });

    for (let c = 0; c < 3; c++) {
      const car = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.0, 14), bodyMat);
      car.add(body);

      const stripe = new THREE.Mesh(new THREE.BoxGeometry(3.26, 0.55, 14.02), stripeMat);
      stripe.position.y = -0.5;
      car.add(stripe);

      const win = new THREE.Mesh(new THREE.BoxGeometry(3.28, 0.9, 12.2), winMat);
      win.position.y = 0.45;
      car.add(win);

      car.position.z = -c * 14.8;
      train.add(car);
    }
    return train;
  }

  private createFlyingCyberMetro(): THREE.Group {
    const train = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      metalness: 0.75,
      roughness: 0.2,
    });
    const cyanGlow = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const pinkGlow = new THREE.MeshBasicMaterial({ color: 0xf472b6 });
    const thrusterMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
    });

    for (let c = 0; c < 4; c++) {
      const car = new THREE.Group();

      const body = new THREE.Mesh(new THREE.BoxGeometry(3.3, 2.7, 13.4), hullMat);
      car.add(body);

      const visor = new THREE.Mesh(new THREE.BoxGeometry(3.38, 0.72, 11.8), cyanGlow);
      visor.position.y = 0.45;
      car.add(visor);

      const bottomTrim = new THREE.Mesh(new THREE.BoxGeometry(3.38, 0.24, 13.45), pinkGlow);
      bottomTrim.position.y = -0.82;
      car.add(bottomTrim);

      for (const tz of [-4.2, 4.2]) {
        const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.95, 0.35, 12), thrusterMat);
        pod.position.set(0, -1.55, tz);
        car.add(pod);
      }

      if (c === 0) {
        const nose = new THREE.Mesh(new THREE.ConeGeometry(1.75, 4.2, 4), hullMat);
        nose.rotation.x = Math.PI / 2;
        nose.rotation.z = Math.PI / 4;
        nose.position.set(0, -0.1, 8.8);
        car.add(nose);

        const headBeam = new THREE.Mesh(
          new THREE.ConeGeometry(1.8, 12, 10, 1, true),
          new THREE.MeshBasicMaterial({
            color: 0x22d3ee,
            transparent: true,
            opacity: 0.2,
            depthWrite: false,
            side: THREE.DoubleSide,
          })
        );
        headBeam.rotation.x = -Math.PI / 2;
        headBeam.position.set(0, 0, 16.5);
        car.add(headBeam);
      }

      car.position.z = -c * 14.4;
      train.add(car);
    }

    const wake = new THREE.Mesh(
      new THREE.PlaneGeometry(2.6, 36),
      new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    wake.rotation.x = -Math.PI / 2;
    wake.position.set(0, -1.2, -68);
    train.add(wake);

    return train;
  }

  private createFlyingCar(accentHex: number, oncoming: boolean): THREE.Group {
    const car = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({
      color: 0x111827,
      metalness: 0.7,
      roughness: 0.25,
    });
    const accentMat = new THREE.MeshBasicMaterial({ color: accentHex });
    const headMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
    const tailMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e });

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.65, 4.4), hullMat);
    car.add(chassis);

    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(1.65, 0.48, 2.2),
      new THREE.MeshStandardMaterial({ color: 0x1e1b4b, metalness: 0.9, roughness: 0.1 })
    );
    canopy.position.set(0, 0.48, -0.15);
    car.add(canopy);

    for (const sx of [-1.07, 1.07]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 4.1), accentMat);
      strip.position.set(sx, -0.05, 0);
      car.add(strip);
    }

    const underglow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 4.6),
      new THREE.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    underglow.rotation.x = -Math.PI / 2;
    underglow.position.y = -0.38;
    car.add(underglow);

    const frontBar = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.18, 0.08), headMat);
    frontBar.position.set(0, 0.02, 2.22);
    car.add(frontBar);

    const rearBar = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.2, 0.08), tailMat);
    rearBar.position.set(0, 0.05, -2.22);
    car.add(rearBar);

    const trail = new THREE.Mesh(
      new THREE.PlaneGeometry(1.4, 11),
      new THREE.MeshBasicMaterial({
        color: oncoming ? 0x38bdf8 : 0xf43f5e,
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    trail.rotation.x = -Math.PI / 2;
    trail.position.set(0, 0.04, -7.8);
    car.add(trail);

    if (!oncoming) {
      car.rotation.y = Math.PI;
    }

    return car;
  }

  private createStreetLamp(side: number, doubleArm = false, isCyber = false): THREE.Group {
    const g = new THREE.Group();
    const poleMat = new THREE.MeshStandardMaterial({
      color: isCyber ? 0x1e293b : 0x94a3b8,
      metalness: 0.6,
      roughness: 0.35,
    });
    const bulbColor = isCyber ? (side > 0 ? 0x22d3ee : 0xec4899) : 0xfef08a;
    const bulbMat = new THREE.MeshBasicMaterial({ color: bulbColor });

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 6.2, 6), poleMat);
    pole.position.set(side * (ROAD_HALF_WIDTH + 1.5), 3.1, 0);
    g.add(pole);

    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 0.12), poleMat);
    arm.position.set(side * (ROAD_HALF_WIDTH + 0.8), 6.1, 0);
    g.add(arm);

    const bulb = new THREE.Mesh(
      isCyber ? new THREE.BoxGeometry(0.9, 0.14, 0.22) : new THREE.SphereGeometry(0.24, 8, 8),
      bulbMat
    );
    bulb.position.set(side * (ROAD_HALF_WIDTH + 0.35), 5.95, 0);
    g.add(bulb);

    if (doubleArm) {
      const arm2 = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.12, 0.12), poleMat);
      arm2.position.set(side * (ROAD_HALF_WIDTH + 2.1), 6.1, 0);
      g.add(arm2);
    }
    return g;
  }

  private rebuildRouteScenery(): void {
    this.clearGroup(this.propGroup);
    this.clearGroup(this.staticRouteGroup);
    this.roadsideProps = [];
    this.lighthouseBeacons = [];
    this.marinaOceanTex = null;
    this.marinaSandTex = null;
    this.marinaFoamMesh = null;
    this.metroTrain = null;
    this.flyingMetro = null;
    this.flyingCars = [];
    this.cyberGridTex = null;
    this.holoSigns = [];

    const id = this.route.id;
    const isCyber = id === 'cyber-chennai';

    this.mapGroup.visible = !isCyber;
    if (isCyber) {
      this.roadMat.map = this.cyberAsphaltTex;
      this.roadMat.opacity = 0.96;
      this.roadMat.roughness = 0.25;
      this.roadMat.metalness = 0.35;
      this.footpathMat.map = this.cyberFootpathTex;
      this.curbA.color.setHex(0x06b6d4);
      this.curbA.emissive.setHex(0x0891b2);
      this.curbB.color.setHex(0x1e1b4b);
      this.curbB.emissive.setHex(0x4c1d95);
    } else {
      this.roadMat.map = this.asphaltTex;
      this.roadMat.opacity = 0.8;
      this.roadMat.roughness = 0.88;
      this.roadMat.metalness = 0.0;
      this.footpathMat.map = this.footpathTex;
      this.curbA.color.setHex(0xdc2626);
      this.curbA.emissive.setHex(0x000000);
      this.curbB.color.setHex(0xf8fafc);
      this.curbB.emissive.setHex(0x000000);
    }
    this.roadMat.needsUpdate = true;
    this.footpathMat.needsUpdate = true;

    if (isCyber) {
      this.cyberGridTex = this.createCyberGridTexture();
      const cyberFloor = new THREE.Mesh(
        new THREE.PlaneGeometry(240, 300),
        new THREE.MeshBasicMaterial({ map: this.cyberGridTex })
      );
      cyberFloor.rotation.x = -Math.PI / 2;
      cyberFloor.position.set(0, -0.06, -100);
      this.staticRouteGroup.add(cyberFloor);

      const railX = -(ROAD_HALF_WIDTH + 8.5);
      const railGlowMat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.72,
      });
      for (const offset of [-1.25, 1.25]) {
        const laserRail = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 290), railGlowMat);
        laserRail.position.set(railX + offset, 8.65, -100);
        this.staticRouteGroup.add(laserRail);
      }

      this.flyingMetro = this.createFlyingCyberMetro();
      this.flyingMetro.position.set(railX, 10.4, -145);
      this.staticRouteGroup.add(this.flyingMetro);

      const carColors = [0x22d3ee, 0xec4899, 0xa855f7, 0xfacc15, 0x4ade80];
      const skyLanes = [
        { x: -16, y: 15.5, dir: 1 as const, speed: 34 },
        { x: -7, y: 19.5, dir: -1 as const, speed: 42 },
        { x: 0, y: 13.5, dir: 1 as const, speed: 30 },
        { x: 9, y: 17.0, dir: -1 as const, speed: 38 },
        { x: 16.5, y: 12.2, dir: 1 as const, speed: 28 },
        { x: 22, y: 21.5, dir: -1 as const, speed: 46 },
        { x: -23, y: 20.5, dir: 1 as const, speed: 40 },
      ];

      for (let i = 0; i < 14; i++) {
        const laneCfg = skyLanes[i % skyLanes.length];
        const accent = carColors[i % carColors.length];
        const carMesh = this.createFlyingCar(accent, laneCfg.dir === 1);
        const startZ = -190 + (i * 230) / 14;
        const baseY = laneCfg.y + (i >= 7 ? 2.2 : 0);
        carMesh.position.set(laneCfg.x + (i >= 7 ? 1.8 : 0), baseY, startZ);
        this.staticRouteGroup.add(carMesh);
        this.flyingCars.push({
          mesh: carMesh,
          speed: laneCfg.speed + (i % 3) * 5,
          direction: laneCfg.dir,
          baseY,
          phase: i * 1.15,
        });
      }
    } else if (id === 'marina') {
      this.marinaSandTex = this.createSandTexture();
      this.marinaOceanTex = this.createOceanTexture();

      const sand = new THREE.Mesh(
        new THREE.PlaneGeometry(34, 280),
        new THREE.MeshStandardMaterial({ map: this.marinaSandTex, roughness: 0.95 })
      );
      sand.rotation.x = -Math.PI / 2;
      sand.position.set(ROAD_HALF_WIDTH + 21, 0.08, -95);
      sand.receiveShadow = true;
      this.staticRouteGroup.add(sand);

      this.marinaFoamMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(4.5, 280),
        new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.72 })
      );
      this.marinaFoamMesh.rotation.x = -Math.PI / 2;
      this.marinaFoamMesh.position.set(ROAD_HALF_WIDTH + 38.5, 0.12, -95);
      this.staticRouteGroup.add(this.marinaFoamMesh);

      const ocean = new THREE.Mesh(
        new THREE.PlaneGeometry(90, 280),
        new THREE.MeshStandardMaterial({
          map: this.marinaOceanTex,
          roughness: 0.22,
          metalness: 0.25,
        })
      );
      ocean.rotation.x = -Math.PI / 2;
      ocean.position.set(ROAD_HALF_WIDTH + 84, 0.04, -95);
      this.staticRouteGroup.add(ocean);
    } else if (id === 'anna-salai') {
      const concreteMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.85 });
      const blueStripMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.5 });

      const deck = new THREE.Mesh(new THREE.BoxGeometry(5.8, 1.3, 280), concreteMat);
      deck.position.set(-(ROAD_HALF_WIDTH + 8.5), 8.2, -95);
      this.staticRouteGroup.add(deck);

      const railStrip = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.65, 280), blueStripMat);
      railStrip.position.set(-(ROAD_HALF_WIDTH + 5.5), 8.6, -95);
      this.staticRouteGroup.add(railStrip);

      this.metroTrain = this.createMetroTrain();
      this.metroTrain.position.set(-(ROAD_HALF_WIDTH + 8.5), 10.4, -140);
      this.staticRouteGroup.add(this.metroTrain);
    }

    const neonPalette = [0xfef08a, 0x38bdf8, 0xf472b6, 0x4ade80, 0xfb923c];
    const cyberBillboards = [
      { label: 'NEO CHENNAI', hex: '#22d3ee' },
      { label: 'CYBER 2099', hex: '#ec4899' },
      { label: 'MAGLEV SKY', hex: '#a855f7' },
      { label: 'KAAPI TECH', hex: '#facc15' },
    ];
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.85 });

    for (let i = 0; i < this.PROP_COUNT; i++) {
      const row = new THREE.Group();

      row.add(this.createStreetLamp(-1, id === 'omr' || isCyber, isCyber));
      row.add(this.createStreetLamp(1, id === 'omr' || isCyber, isCyber));

      if (isCyber) {
        const trackRing = new THREE.Mesh(
          new THREE.TorusGeometry(2.6, 0.08, 8, 24),
          new THREE.MeshBasicMaterial({
            color: i % 2 === 0 ? 0x22d3ee : 0xec4899,
            transparent: true,
            opacity: 0.65,
          })
        );
        trackRing.position.set(-(ROAD_HALF_WIDTH + 8.5), 10.2, 0);
        row.add(trackRing);

        for (const side of [-1, 1]) {
          if ((i + (side > 0 ? 1 : 0)) % 2 === 0) {
            const bb = cyberBillboards[(i + (side > 0 ? 2 : 0)) % cyberBillboards.length];
            const sign = new THREE.Mesh(
              new THREE.PlaneGeometry(7.8, 3.0),
              new THREE.MeshBasicMaterial({
                map: this.getCyberBillboardTexture(bb.label, bb.hex),
                transparent: true,
                opacity: 0.9,
                side: THREE.DoubleSide,
              })
            );
            sign.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
            sign.position.set(side > 0 ? 12.2 : -20.2, 11 + (i % 3) * 3.5, 0);
            row.add(sign);
            this.holoSigns.push(sign);
          }
        }

        if (i % 3 === 0) {
          const archColor = i % 6 === 0 ? 0x22d3ee : 0xec4899;
          const archMat = new THREE.MeshBasicMaterial({ color: archColor });
          const span = ROAD_HALF_WIDTH * 2 + 4.4;

          const topBar = new THREE.Mesh(new THREE.BoxGeometry(span, 0.36, 0.45), archMat);
          topBar.position.set(0, 9.2, 0);
          row.add(topBar);

          for (const side of [-1, 1]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.36, 9.2, 0.45), archMat);
            leg.position.set(side * (span / 2), 4.6, 0);
            row.add(leg);
          }
        }
      } else if (id === 'marina') {
        const palm = this.createPalmTree();
        palm.position.set(ROAD_HALF_WIDTH + 6.5, 0, -5);
        palm.rotation.y = i * 1.1;
        row.add(palm);

        if (i % 6 === 2) {
          const lighthouse = this.createMarinaLighthouse();
          lighthouse.position.set(ROAD_HALF_WIDTH + 15, 0, 0);
          row.add(lighthouse);
        }
      } else if (id === 'anna-salai') {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.8, 8.0, 1.8), pillarMat);
        pillar.position.set(-(ROAD_HALF_WIDTH + 8.5), 4.0, 0);
        row.add(pillar);

        const cap = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.9, 2.2), pillarMat);
        cap.position.set(-(ROAD_HALF_WIDTH + 8.5), 7.6, 0);
        row.add(cap);

        const tree = this.createPalmTree();
        tree.position.set(ROAD_HALF_WIDTH + 4.8, 0, -8);
        row.add(tree);
      } else if (id === 'tnagar') {
        if (i % 3 === 0) {
          const banner = new THREE.Mesh(
            new THREE.BoxGeometry(ROAD_HALF_WIDTH * 2 + 4, 0.9, 0.3),
            new THREE.MeshBasicMaterial({ color: neonPalette[i % neonPalette.length] })
          );
          banner.position.set(0, 7.6, 0);
          row.add(banner);
        }
      }

      row.position.z = -i * this.PROP_SPACING + 10;
      this.roadsideProps.push(row);
      this.propGroup.add(row);
    }
  }

  public update(dt: number, speed: number, totalDistance: number): void {
    this.elapsed += dt;
    const moveZ = speed * dt;

    for (const seg of this.roadSegments) {
      seg.position.z += moveZ;
      if (seg.position.z > this.SEGMENT_LENGTH) {
        seg.position.z -= this.SEGMENT_COUNT * this.SEGMENT_LENGTH;
      }
    }

    for (const row of this.roadsideProps) {
      row.position.z += moveZ;
      if (row.position.z > 24) {
        row.position.z -= this.PROP_COUNT * this.PROP_SPACING;
      }
    }

    if (this.cyberGridTex) {
      this.cyberGridTex.offset.y -= moveZ * 0.072;
    }
    if (this.flyingMetro) {
      this.flyingMetro.position.z += (speed + 36) * dt;
      this.flyingMetro.position.y = 10.4 + Math.sin(this.elapsed * 3.8) * 0.28;
      if (this.flyingMetro.position.z > 90) {
        this.flyingMetro.position.z = -240;
      }
    }
    for (const fc of this.flyingCars) {
      if (fc.direction === 1) {
        fc.mesh.position.z += (speed + fc.speed) * dt;
        if (fc.mesh.position.z > 40) {
          fc.mesh.position.z = -205;
        }
      } else {
        fc.mesh.position.z -= fc.speed * dt;
        if (fc.mesh.position.z < -205) {
          fc.mesh.position.z = 36;
        }
      }
      fc.mesh.position.y = fc.baseY + Math.sin(this.elapsed * 3.2 + fc.phase) * 0.35;
    }
    for (let i = 0; i < this.holoSigns.length; i++) {
      const mat = this.holoSigns[i].material as THREE.MeshBasicMaterial;
      mat.opacity = 0.78 + Math.sin(this.elapsed * 5 + i * 1.7) * 0.16;
    }

    if (this.marinaOceanTex) {
      this.marinaOceanTex.offset.y -= moveZ * 0.036;
      this.marinaOceanTex.offset.x = Math.sin(this.elapsed * 1.4) * 0.06;
    }
    if (this.marinaSandTex) {
      this.marinaSandTex.offset.y -= moveZ * 0.05;
    }
    if (this.marinaFoamMesh) {
      this.marinaFoamMesh.position.x = ROAD_HALF_WIDTH + 38.5 + Math.sin(this.elapsed * 2.2) * 1.1;
    }
    for (const beacon of this.lighthouseBeacons) {
      beacon.rotation.y += dt * 1.8;
    }

    if (this.metroTrain) {
      this.metroTrain.position.z += (speed + 26) * dt;
      if (this.metroTrain.position.z > 80) {
        this.metroTrain.position.z = -220;
      }
    }

    if (this.route.id !== 'cyber-chennai') {
      this.updateMapTiles(totalDistance);
    }
  }

  private updateMapTiles(totalDistance: number): void {
    const { lat, lon } = advanceLatLon(
      this.route.startLat,
      this.route.startLon,
      totalDistance,
      this.route.headingDeg
    );

    const tileFloat = latLonToTile(lat, lon, this.zoom);
    const centerTileX = Math.floor(tileFloat.x);
    const centerTileY = Math.floor(tileFloat.y);
    const fracX = tileFloat.x - centerTileX;
    const fracY = tileFloat.y - centerTileY;

    const tileSize = metersPerTile(lat, this.zoom);
    const headingRad = (this.route.headingDeg * Math.PI) / 180;

    this.mapGroup.rotation.y = headingRad;

    const radius = 2;
    const activeKeys = new Set<string>();

    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        const tx = centerTileX + dx;
        const ty = centerTileY + dy;
        const key = `${this.mapStyle}_${this.zoom}_${tx}_${ty}`;
        activeKeys.add(key);

        let mesh = this.tileCache.get(key);
        if (!mesh) {
          const url = MAP_TILE_URLS[this.mapStyle](this.zoom, tx, ty);
          const geo = new THREE.PlaneGeometry(tileSize, tileSize);
          const mat = new THREE.MeshBasicMaterial({ color: 0x334155 });
          mesh = new THREE.Mesh(geo, mat);
          mesh.rotation.x = -Math.PI / 2;
          mesh.position.y = -0.08;

          this.textureLoader.load(url, (tex) => {
            tex.colorSpace = THREE.SRGBColorSpace;
            mat.color.setHex(0xffffff);
            mat.map = tex;
            mat.needsUpdate = true;
          });

          this.tileCache.set(key, mesh);
          this.mapGroup.add(mesh);
        }

        mesh.position.x = (dx - fracX + 0.5) * tileSize;
        mesh.position.z = (dy - fracY + 0.5) * tileSize;
      }
    }

    for (const [key, mesh] of this.tileCache.entries()) {
      if (!activeKeys.has(key)) {
        this.mapGroup.remove(mesh);
        mesh.geometry.dispose();
        const mat = mesh.material as THREE.MeshBasicMaterial;
        mat.map?.dispose();
        mat.dispose();
        this.tileCache.delete(key);
      }
    }
  }
}