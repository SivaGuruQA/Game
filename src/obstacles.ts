import * as THREE from 'three';
import { LANE_POSITIONS } from './routes';
import { PlayerHitbox } from './player';

export type ObstacleKind = 'auto' | 'bus' | 'puddle' | 'gate' | 'ramp';
export type CollectibleKind = 'coin' | 'coffee' | 'surfboard';

export interface ActiveObstacle {
  kind: ObstacleKind;
  lane: number;
  mesh: THREE.Group;
  width: number;
  height: number;
  depth: number;
  bottomClearance: number;
  roofY: number;
  label: string;
  dodged: boolean;
  walkedOn: boolean;
  extraSpeed: number;
  wheels: THREE.Object3D[];
  bodyGroup?: THREE.Group;
  beacons?: THREE.Mesh[];
  phase: number;
}

export interface ActiveCollectible {
  kind: CollectibleKind;
  lane: number;
  mesh: THREE.Group;
  baseY: number;
  collected: boolean;
  steamPuffs?: THREE.Mesh[];
  phase: number;
}

export interface ObstacleUpdateResult {
  hitLabel: string | null;
  puddleSplashed: boolean;
  coinsCollected: number;
  coffeeCollected: boolean;
  surfboardCollected: boolean;
  bonusPoints: number;
  bonusText: string | null;
  groundY: number;
}

interface BusLivery {
  name: string;
  lowerHex: number;
  upperHex: number;
  stripeHex: number;
  routes: string[];
}

const MTC_LIVERIES: BusLivery[] = [
  {
    name: 'MTC City Bus',
    lowerHex: 0xdc2626,
    upperHex: 0xf8fafc,
    stripeHex: 0xfacc15,
    routes: ['13B MARINA', '21G TAMBARAM', '27B CMBT'],
  },
  {
    name: 'MTC Electric Bus',
    lowerHex: 0x16a34a,
    upperHex: 0xf0fdf4,
    stripeHex: 0x0ea5e9,
    routes: ['45B GUINDY', '102 OMR', '29C PERAMBUR'],
  },
  {
    name: 'MTC Gold AC Bus',
    lowerHex: 0xd97706,
    upperHex: 0x1e293b,
    stripeHex: 0xfef08a,
    routes: ['570S SIRUSERI', 'M70 KOYAMBEDU', '21L BROADWAY'],
  },
];

function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class ObstacleManager {
  private readonly scene: THREE.Scene;
  private obstacles: ActiveObstacle[] = [];
  private collectibles: ActiveCollectible[] = [];
  private spawnDistRemaining = 18;
  private elapsed = 0;
  private lastVehicleLane = -1;
  private rng: () => number = Math.random;

  private readonly busWheelGeo: THREE.CylinderGeometry;
  private readonly autoWheelGeo: THREE.CylinderGeometry;
  private readonly tireMat: THREE.MeshStandardMaterial;
  private readonly hubMat: THREE.MeshStandardMaterial;
  private readonly glassMat: THREE.MeshStandardMaterial;
  private readonly darkMetalMat: THREE.MeshStandardMaterial;
  private readonly headlightMat: THREE.MeshBasicMaterial;
  private readonly lightBeamMat: THREE.MeshBasicMaterial;
  private readonly tailLightMat: THREE.MeshBasicMaterial;
  private readonly hazardTex: THREE.CanvasTexture;
  private readonly puddleTex: THREE.CanvasTexture;
  private readonly rampChevronTex: THREE.CanvasTexture;
  private readonly routeBoardCache = new Map<string, THREE.CanvasTexture>();

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.busWheelGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.3, 14);
    this.busWheelGeo.rotateZ(Math.PI / 2);

    this.autoWheelGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.2, 12);
    this.autoWheelGeo.rotateZ(Math.PI / 2);

    this.tireMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.9 });
    this.hubMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.7, roughness: 0.3 });
    this.glassMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      metalness: 0.75,
      roughness: 0.15,
    });
    this.darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 });
    this.headlightMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 });
    this.lightBeamMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.tailLightMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });

    this.hazardTex = this.createHazardStripeTexture();
    this.puddleTex = this.createPuddleTexture();
    this.rampChevronTex = this.createRampChevronTexture();
  }

  public reset(seed?: number): void {
    for (const obs of this.obstacles) this.scene.remove(obs.mesh);
    for (const col of this.collectibles) this.scene.remove(col.mesh);
    this.obstacles = [];
    this.collectibles = [];
    this.spawnDistRemaining = 18;
    this.lastVehicleLane = -1;
    this.rng = seed !== undefined ? createSeededRng(seed) : Math.random;
  }

  public spawnFloodSurfboard(): void {
    const targetZ = -56;
    const blockedLanes = new Set<number>();
    for (const obs of this.obstacles) {
      if (Math.abs(obs.mesh.position.z - targetZ) < 12) {
        blockedLanes.add(obs.lane);
      }
    }
    const openLanes = [1, 0, 2].filter((l) => !blockedLanes.has(l));
    const lane = openLanes.length > 0 ? openLanes[0] : 1;

    const board = this.createSurfboardPickup(lane, targetZ, 0);
    this.collectibles.push(board);
    this.scene.add(board.mesh);
  }

  private getRouteBoardTexture(text: string): THREE.CanvasTexture {
    const existing = this.routeBoardCache.get(text);
    if (existing) return existing;

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, 256, 64);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 252, 60);

    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 28px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 34);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.routeBoardCache.set(text, tex);
    return tex;
  }

  private createRampChevronTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, 128, 256);

    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 0, 12, 256);
    ctx.fillRect(116, 0, 12, 256);

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let y = 55; y < 240; y += 64) {
      ctx.beginPath();
      ctx.moveTo(28, y + 22);
      ctx.lineTo(64, y - 14);
      ctx.lineTo(100, y + 22);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createHazardStripeTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 0, 256, 64);

    ctx.fillStyle = '#111827';
    for (let x = -64; x < 320; x += 36) {
      ctx.beginPath();
      ctx.moveTo(x, 64);
      ctx.lineTo(x + 18, 64);
      ctx.lineTo(x + 42, 0);
      ctx.lineTo(x + 24, 0);
      ctx.closePath();
      ctx.fill();
    }

    ctx.fillStyle = '#0284c7';
    ctx.fillRect(58, 12, 140, 40);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('CMRL SLIDE ↓', 128, 33);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createPuddleTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
    grad.addColorStop(0, '#38bdf8');
    grad.addColorStop(0.65, '#0284c7');
    grad.addColorStop(1, '#0c4a6e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);

    ctx.strokeStyle = 'rgba(224, 242, 254, 0.45)';
    ctx.lineWidth = 3;
    for (const r of [16, 32, 48]) {
      ctx.beginPath();
      ctx.arc(64, 64, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createWheelMesh(isBus: boolean): THREE.Group {
    const w = new THREE.Group();
    const tire = new THREE.Mesh(isBus ? this.busWheelGeo : this.autoWheelGeo, this.tireMat);
    w.add(tire);

    const hubRadius = isBus ? 0.24 : 0.14;
    const hubWidth = isBus ? 0.33 : 0.22;
    const hubGeo = new THREE.CylinderGeometry(hubRadius, hubRadius, hubWidth, 8);
    hubGeo.rotateZ(Math.PI / 2);
    const hub = new THREE.Mesh(hubGeo, this.hubMat);
    w.add(hub);

    const spoke = new THREE.Mesh(
      new THREE.BoxGeometry(hubWidth + 0.02, hubRadius * 1.6, 0.06),
      this.darkMetalMat
    );
    w.add(spoke);

    return w;
  }

  private spawnRoofParkourConvoy(spawnZ: number): number {
    const lane = Math.floor(this.rng() * 3);
    const rampDepth = 7.4;
    const busDepth = 6.2;

    const ramp = this.createParkourRamp(lane, spawnZ, rampDepth);
    this.obstacles.push(ramp);
    this.scene.add(ramp.mesh);

    const bus1Z = spawnZ - rampDepth * 0.5 - busDepth * 0.5 + 0.12;
    const bus1 = this.createMtcBus(lane, bus1Z, true);
    this.obstacles.push(bus1);
    this.scene.add(bus1.mesh);

    for (let i = -1; i <= 1; i++) {
      const coin = this.createCoin(lane, bus1Z + i * 2.1, bus1.roofY + 0.15);
      this.collectibles.push(coin);
      this.scene.add(coin.mesh);
    }

    let extraMeters = 12;
    if (this.rng() < 0.65) {
      const hopSideways = this.rng() < 0.5;
      let lane2 = lane;
      if (hopSideways) {
        if (lane === 0) lane2 = 1;
        else if (lane === 2) lane2 = 1;
        else lane2 = this.rng() < 0.5 ? 0 : 2;
      }

      const gap = hopSideways ? 3.5 : 5.2;
      const bus2Z = bus1Z - busDepth - gap;
      const bus2 = this.createMtcBus(lane2, bus2Z, true);
      this.obstacles.push(bus2);
      this.scene.add(bus2.mesh);

      if (this.rng() < 0.35) {
        const coffee = this.createFilterCoffee(lane2, bus2Z, bus2.roofY + 0.15);
        this.collectibles.push(coffee);
        this.scene.add(coffee.mesh);
      } else {
        for (let i = -1; i <= 1; i++) {
          const coin = this.createCoin(lane2, bus2Z + i * 2.1, bus2.roofY + 0.15);
          this.collectibles.push(coin);
          this.scene.add(coin.mesh);
        }
      }
      extraMeters = 22;
    }

    const otherLane = (lane + 1 + Math.floor(this.rng() * 2)) % 3;
    if (this.rng() < 0.5) {
      const streetObs =
        this.rng() < 0.55
          ? this.createMonsoonPuddle(otherLane, spawnZ - 4)
          : this.createMetroGate(otherLane, spawnZ - 6);
      this.obstacles.push(streetObs);
      this.scene.add(streetObs.mesh);
    }

    this.lastVehicleLane = lane;
    return extraMeters;
  }

  private spawnWave(floodActive: boolean, playerSurfing: boolean): number {
    const spawnZ = -142;

    if (this.rng() < 0.42) {
      return this.spawnRoofParkourConvoy(spawnZ);
    }

    const roll = this.rng();
    const isVehicle = roll < 0.56;

    let lane = Math.floor(this.rng() * 3);
    if (isVehicle && lane === this.lastVehicleLane && this.rng() < 0.7) {
      lane = (lane + 1 + Math.floor(this.rng() * 2)) % 3;
    }

    let obs: ActiveObstacle;
    if (roll < 0.33) {
      obs = this.createShareAuto(lane, spawnZ);
      this.lastVehicleLane = lane;
    } else if (roll < 0.56) {
      obs = this.createMtcBus(lane, spawnZ, false);
      this.lastVehicleLane = lane;
    } else if (roll < 0.82) {
      obs = this.createMonsoonPuddle(lane, spawnZ);
    } else {
      obs = this.createMetroGate(lane, spawnZ);
    }

    this.obstacles.push(obs);
    this.scene.add(obs.mesh);

    const openLane = (lane + 1 + Math.floor(this.rng() * 2)) % 3;
    const pickupRoll = this.rng();
    const surfChance = floodActive ? (playerSurfing ? 0.18 : 0.48) : 0;

    if (pickupRoll < surfChance) {
      const board = this.createSurfboardPickup(openLane, spawnZ - 5, 0);
      this.collectibles.push(board);
      this.scene.add(board.mesh);
    } else if (pickupRoll < surfChance + 0.22) {
      const coffee = this.createFilterCoffee(openLane, spawnZ - 6, 0);
      this.collectibles.push(coffee);
      this.scene.add(coffee.mesh);
    } else {
      for (let i = 0; i < 3; i++) {
        const coin = this.createCoin(openLane, spawnZ - i * 4.5, 0);
        this.collectibles.push(coin);
        this.scene.add(coin.mesh);
      }
    }

    return 0;
  }

  private createSurfboardPickup(lane: number, z: number, baseY: number): ActiveCollectible {
    const g = new THREE.Group();

    const shape = new THREE.Shape();
    shape.moveTo(0, 0.95);
    shape.quadraticCurveTo(0.42, 0.35, 0.34, -0.58);
    shape.quadraticCurveTo(0.2, -0.92, 0, -0.9);
    shape.quadraticCurveTo(-0.2, -0.92, -0.34, -0.58);
    shape.quadraticCurveTo(-0.42, 0.35, 0, 0.95);

    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: false });
    geo.translate(0, 0, -0.04);

    const board = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        color: 0x06b6d4,
        emissive: 0x22d3ee,
        emissiveIntensity: 0.65,
        roughness: 0.2,
        metalness: 0.5,
      })
    );
    board.position.y = 1.3;
    board.rotation.z = 0.22;
    g.add(board);

    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 1.4, 0.11),
      new THREE.MeshBasicMaterial({ color: 0xec4899 })
    );
    stripe.position.y = 1.3;
    stripe.rotation.z = 0.22;
    g.add(stripe);

    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.95, 0.07, 10, 24),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 })
    );
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 0.28;
    g.add(halo);

    g.position.set(LANE_POSITIONS[lane], baseY, z);
    return {
      kind: 'surfboard',
      lane,
      mesh: g,
      baseY,
      collected: false,
      phase: this.rng() * Math.PI * 2,
    };
  }

  private createParkourRamp(lane: number, z: number, depth: number): ActiveObstacle {
    const root = new THREE.Group();
    const width = 2.42;
    const height = 3.08;

    const shape = new THREE.Shape();
    shape.moveTo(-depth / 2, 0);
    shape.lineTo(depth / 2, 0);
    shape.lineTo(depth / 2, height);
    shape.closePath();

    const wedgeGeo = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
    wedgeGeo.translate(0, 0, -width / 2);
    wedgeGeo.rotateY(Math.PI / 2);

    const wedge = new THREE.Mesh(
      wedgeGeo,
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7, metalness: 0.25 })
    );
    wedge.castShadow = true;
    wedge.receiveShadow = true;
    root.add(wedge);

    const slopeLen = Math.hypot(depth, height);
    const slopeAngle = Math.atan2(height, depth);
    const deck = new THREE.Mesh(
      new THREE.PlaneGeometry(width - 0.08, slopeLen),
      new THREE.MeshStandardMaterial({
        map: this.rampChevronTex,
        emissive: 0x0c4a6e,
        emissiveIntensity: 0.35,
        roughness: 0.45,
      })
    );
    deck.position.set(0, height / 2 + 0.04, 0);
    deck.rotation.x = -Math.PI / 2 + slopeAngle;
    root.add(deck);

    const beacons: THREE.Mesh[] = [];
    for (const sx of [-width / 2 + 0.14, width / 2 - 0.14]) {
      const b = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
      );
      b.position.set(sx, 0.22, depth / 2 - 0.12);
      root.add(b);
      beacons.push(b);
    }

    root.position.set(LANE_POSITIONS[lane], 0, z);
    return {
      kind: 'ramp',
      lane,
      mesh: root,
      width,
      height,
      depth,
      bottomClearance: 0,
      roofY: height,
      label: 'Parkour Ramp',
      dodged: false,
      walkedOn: false,
      extraSpeed: 0,
      wheels: [],
      beacons,
      phase: this.rng() * Math.PI * 2,
    };
  }

  private createShareAuto(lane: number, z: number): ActiveObstacle {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    const wheels: THREE.Object3D[] = [];

    const yellowMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      roughness: 0.4,
      metalness: 0.15,
    });
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.85 });

    const lowerRear = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.78, 1.95), yellowMat);
    lowerRear.position.set(0, 0.72, -0.35);
    lowerRear.castShadow = true;
    bodyGroup.add(lowerRear);

    const nose = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.72, 0.85), yellowMat);
    nose.position.set(0, 0.68, 0.92);
    nose.castShadow = true;
    bodyGroup.add(nose);

    const bumper = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.14, 0.14), this.darkMetalMat);
    bumper.position.set(0, 0.38, 1.38);
    bodyGroup.add(bumper);

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.56, 0.08), this.glassMat);
    windshield.position.set(0, 1.32, 0.86);
    windshield.rotation.x = -0.22;
    bodyGroup.add(windshield);

    for (const sx of [-0.74, 0.74]) {
      for (const sz of [-1.22, 0.52]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.68, 0.08), this.darkMetalMat);
        pillar.position.set(sx, 1.4, sz);
        bodyGroup.add(pillar);
      }
    }

    const roofBase = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.24, 2.25), canopyMat);
    roofBase.position.set(0, 1.78, -0.15);
    roofBase.castShadow = true;
    bodyGroup.add(roofBase);

    const roofCrown = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.14, 2.0), canopyMat);
    roofCrown.position.set(0, 1.94, -0.15);
    bodyGroup.add(roofCrown);

    const lampRim = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.12, 12), this.darkMetalMat);
    lampRim.rotation.x = Math.PI / 2;
    lampRim.position.set(0, 0.8, 1.35);
    bodyGroup.add(lampRim);

    const lampBulb = new THREE.Mesh(new THREE.CircleGeometry(0.14, 12), this.headlightMat);
    lampBulb.position.set(0, 0.8, 1.42);
    bodyGroup.add(lampBulb);

    const beam = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 4.2), this.lightBeamMat);
    beam.rotation.x = -Math.PI / 2;
    beam.position.set(0, 0.1, 3.4);
    bodyGroup.add(beam);

    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.14, 0.04),
      new THREE.MeshBasicMaterial({ color: 0xfde047 })
    );
    plate.position.set(0, 0.52, 1.36);
    bodyGroup.add(plate);

    for (const sx of [-0.58, 0.58]) {
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.14, 0.06), this.tailLightMat);
      tail.position.set(sx, 0.72, -1.34);
      bodyGroup.add(tail);
    }

    root.add(bodyGroup);

    const frontWheel = this.createWheelMesh(false);
    frontWheel.position.set(0, 0.28, 1.02);
    root.add(frontWheel);
    wheels.push(frontWheel);

    for (const sx of [-0.74, 0.74]) {
      const rearWheel = this.createWheelMesh(false);
      rearWheel.position.set(sx, 0.28, -0.82);
      root.add(rearWheel);
      wheels.push(rearWheel);
    }

    root.position.set(LANE_POSITIONS[lane], 0, z);
    return {
      kind: 'auto',
      lane,
      mesh: root,
      width: 1.75,
      height: 2.0,
      depth: 2.8,
      bottomClearance: 0,
      roofY: 2.02,
      label: 'Share Auto-Rickshaw',
      dodged: false,
      walkedOn: false,
      extraSpeed: 8.0,
      wheels,
      bodyGroup,
      phase: this.rng() * Math.PI * 2,
    };
  }

  private createMtcBus(lane: number, z: number, parkedForRamp: boolean): ActiveObstacle {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    const wheels: THREE.Object3D[] = [];
    const beacons: THREE.Mesh[] = [];

    const livery = MTC_LIVERIES[Math.floor(this.rng() * MTC_LIVERIES.length)];
    const routeText = livery.routes[Math.floor(this.rng() * livery.routes.length)];

    const lowerMat = new THREE.MeshStandardMaterial({ color: livery.lowerHex, roughness: 0.45 });
    const upperMat = new THREE.MeshStandardMaterial({ color: livery.upperHex, roughness: 0.5 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: livery.stripeHex, roughness: 0.4 });

    const lowerBody = new THREE.Mesh(new THREE.BoxGeometry(2.42, 1.15, 6.2), lowerMat);
    lowerBody.position.y = 1.02;
    lowerBody.castShadow = true;
    bodyGroup.add(lowerBody);

    const upperBody = new THREE.Mesh(new THREE.BoxGeometry(2.38, 1.42, 6.12), upperMat);
    upperBody.position.y = 2.28;
    upperBody.castShadow = true;
    bodyGroup.add(upperBody);

    const roofPad = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 0.08, 5.7),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85 })
    );
    roofPad.position.set(0, 3.02, 0);
    roofPad.receiveShadow = true;
    bodyGroup.add(roofPad);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.44, 0.22, 6.24), stripeMat);
    stripe.position.y = 1.56;
    bodyGroup.add(stripe);

    const frontWindshield = new THREE.Mesh(new THREE.BoxGeometry(2.12, 0.96, 0.08), this.glassMat);
    frontWindshield.position.set(0, 2.15, 3.06);
    bodyGroup.add(frontWindshield);

    const sideWin = new THREE.Mesh(new THREE.BoxGeometry(2.42, 0.82, 5.2), this.glassMat);
    sideWin.position.set(0, 2.22, -0.2);
    bodyGroup.add(sideWin);

    const routeBoard = new THREE.Mesh(
      new THREE.PlaneGeometry(1.85, 0.36),
      new THREE.MeshBasicMaterial({ map: this.getRouteBoardTexture(routeText) })
    );
    routeBoard.position.set(0, 2.78, 3.08);
    bodyGroup.add(routeBoard);

    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.42, 0.08), this.darkMetalMat);
    grille.position.set(0, 0.92, 3.1);
    bodyGroup.add(grille);

    const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.46, 0.24, 0.2), this.darkMetalMat);
    bumper.position.set(0, 0.52, 3.12);
    bodyGroup.add(bumper);

    for (const sx of [-0.88, 0.88]) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.22, 0.08), this.headlightMat);
      lamp.position.set(sx, 0.9, 3.11);
      bodyGroup.add(lamp);

      if (!parkedForRamp) {
        const beam = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 5.6), this.lightBeamMat);
        beam.rotation.x = -Math.PI / 2;
        beam.position.set(sx, 0.1, 5.9);
        bodyGroup.add(beam);
      } else {
        const haz = new THREE.Mesh(
          new THREE.SphereGeometry(0.14, 8, 8),
          new THREE.MeshBasicMaterial({ color: 0xf59e0b })
        );
        haz.position.set(sx * 1.15, 3.06, 2.85);
        bodyGroup.add(haz);
        beacons.push(haz);
      }

      const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.42, 0.12), this.darkMetalMat);
      mirror.position.set(sx * 1.46, 2.05, 2.95);
      bodyGroup.add(mirror);
    }

    root.add(bodyGroup);

    for (const sx of [-1.14, 1.14]) {
      for (const sz of [1.85, -1.85]) {
        const wheel = this.createWheelMesh(true);
        wheel.position.set(sx, 0.46, sz);
        root.add(wheel);
        wheels.push(wheel);
      }
    }

    root.position.set(LANE_POSITIONS[lane], 0, z);
    return {
      kind: 'bus',
      lane,
      mesh: root,
      width: 2.42,
      height: 3.05,
      depth: 6.2,
      bottomClearance: 0,
      roofY: 3.06,
      label: `${livery.name} (${routeText})`,
      dodged: false,
      walkedOn: false,
      extraSpeed: parkedForRamp ? 0 : 5.5,
      wheels,
      bodyGroup: parkedForRamp ? undefined : bodyGroup,
      beacons: beacons.length > 0 ? beacons : undefined,
      phase: this.rng() * Math.PI * 2,
    };
  }

  private createMonsoonPuddle(lane: number, z: number): ActiveObstacle {
    const g = new THREE.Group();

    const water = new THREE.Mesh(
      new THREE.CylinderGeometry(1.42, 1.48, 0.1, 20),
      new THREE.MeshStandardMaterial({
        map: this.puddleTex,
        roughness: 0.12,
        metalness: 0.45,
        transparent: true,
        opacity: 0.9,
      })
    );
    water.position.y = 0.08;
    g.add(water);

    const coneMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.5 });
    const collarMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });

    for (const sx of [-1.05, 1.05]) {
      const coneGroup = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.55), this.darkMetalMat);
      base.position.y = 0.06;
      coneGroup.add(base);

      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.72, 10), coneMat);
      cone.position.y = 0.42;
      cone.castShadow = true;
      coneGroup.add(cone);

      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.14, 10), collarMat);
      collar.position.y = 0.46;
      coneGroup.add(collar);

      coneGroup.position.set(sx, 0, sx > 0 ? 0.25 : -0.25);
      g.add(coneGroup);
    }

    g.position.set(LANE_POSITIONS[lane], 0, z);
    return {
      kind: 'puddle',
      lane,
      mesh: g,
      width: 2.25,
      height: 0.75,
      depth: 2.4,
      bottomClearance: 0,
      roofY: 0,
      label: 'Monsoon Puddle',
      dodged: false,
      walkedOn: false,
      extraSpeed: 0,
      wheels: [],
      phase: 0,
    };
  }

  private createMetroGate(lane: number, z: number): ActiveObstacle {
    const g = new THREE.Group();
    const beacons: THREE.Mesh[] = [];
    const postMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.5, roughness: 0.5 });
    const concreteMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.9 });

    for (const side of [-1.28, 1.28]) {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.35, 0.48), concreteMat);
      base.position.set(side, 0.18, 0);
      g.add(base);

      const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.75, 0.22), postMat);
      post.position.set(side, 1.48, 0);
      post.castShadow = true;
      g.add(post);

      const beacon = new THREE.Mesh(
        new THREE.SphereGeometry(0.18, 10, 8),
        new THREE.MeshBasicMaterial({ color: 0xf59e0b })
      );
      beacon.position.set(side, 2.95, 0);
      g.add(beacon);
      beacons.push(beacon);
    }

    const beamMat = new THREE.MeshStandardMaterial({ map: this.hazardTex, roughness: 0.4 });
    const beam = new THREE.Mesh(new THREE.BoxGeometry(2.85, 0.96, 0.42), beamMat);
    beam.position.set(0, 1.76, 0);
    beam.castShadow = true;
    g.add(beam);

    g.position.set(LANE_POSITIONS[lane], 0, z);
    return {
      kind: 'gate',
      lane,
      mesh: g,
      width: 2.5,
      height: 2.3,
      depth: 0.9,
      bottomClearance: 1.15,
      roofY: 0,
      label: 'CMRL Caution Gate (Swipe Down!)',
      dodged: false,
      walkedOn: false,
      extraSpeed: 0,
      wheels: [],
      beacons,
      phase: this.rng() * Math.PI * 2,
    };
  }

  private createCoin(lane: number, z: number, baseY: number): ActiveCollectible {
    const g = new THREE.Group();
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      metalness: 0.8,
      roughness: 0.2,
      emissive: 0x78350f,
      emissiveIntensity: 0.22,
    });

    const coin = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.12, 16), goldMat);
    coin.rotation.x = Math.PI / 2;
    coin.position.y = 1.05;
    g.add(coin);

    const inner = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.28, 0.14, 12),
      new THREE.MeshStandardMaterial({ color: 0xfef08a, metalness: 0.6, roughness: 0.2 })
    );
    inner.rotation.x = Math.PI / 2;
    inner.position.y = 1.05;
    g.add(inner);

    g.position.set(LANE_POSITIONS[lane], baseY, z);
    return { kind: 'coin', lane, mesh: g, baseY, collected: false, phase: z * 0.15 };
  }

  private createFilterCoffee(lane: number, z: number, baseY: number): ActiveCollectible {
    const g = new THREE.Group();
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      metalness: 0.85,
      roughness: 0.18,
      emissive: 0x92400e,
      emissiveIntensity: 0.25,
    });

    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.24, 0.68, 14), brassMat);
    cup.position.y = 1.18;
    g.add(cup);

    const froth = new THREE.Mesh(
      new THREE.CylinderGeometry(0.29, 0.29, 0.04, 12),
      new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.7 })
    );
    froth.position.y = 1.52;
    g.add(froth);

    const davara = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.36, 0.22, 14), brassMat);
    davara.position.y = 0.84;
    g.add(davara);

    const steamPuffs: THREE.Mesh[] = [];
    const steamMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.55,
    });
    for (let i = 0; i < 3; i++) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), steamMat);
      puff.position.set((i - 1) * 0.1, 1.65 + i * 0.24, 0);
      g.add(puff);
      steamPuffs.push(puff);
    }

    g.position.set(LANE_POSITIONS[lane], baseY, z);
    return {
      kind: 'coffee',
      lane,
      mesh: g,
      baseY,
      collected: false,
      steamPuffs,
      phase: this.rng() * Math.PI * 2,
    };
  }

  public update(
    dt: number,
    speed: number,
    player: PlayerHitbox,
    turboActive: boolean,
    floodActive = false,
    playerSurfing = false
  ): ObstacleUpdateResult {
    this.elapsed += dt;

    const result: ObstacleUpdateResult = {
      hitLabel: null,
      puddleSplashed: false,
      coinsCollected: 0,
      coffeeCollected: false,
      surfboardCollected: false,
      bonusPoints: 0,
      bonusText: null,
      groundY: 0,
    };

    this.spawnDistRemaining -= speed * dt;
    if (this.spawnDistRemaining <= 0) {
      const extraMeters = this.spawnWave(floodActive, playerSurfing);
      this.spawnDistRemaining = 26 + extraMeters;
    }

    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const obs = this.obstacles[i];
      const travelSpeed = speed + obs.extraSpeed;
      obs.mesh.position.z += travelSpeed * dt;

      if (obs.wheels.length > 0 && obs.extraSpeed > 0) {
        const wheelSpin = (travelSpeed * dt) / (obs.kind === 'bus' ? 0.46 : 0.28);
        for (const wheel of obs.wheels) {
          wheel.rotation.x += wheelSpin;
        }
      }
      if (obs.bodyGroup) {
        const bounceAmp = obs.kind === 'auto' ? 0.04 : 0.025;
        obs.bodyGroup.position.y = Math.sin(this.elapsed * 14 + obs.phase) * bounceAmp;
      }

      if (obs.beacons) {
        const pulse = Math.sin(this.elapsed * 10 + obs.phase) > 0;
        for (const beacon of obs.beacons) {
          const mat = beacon.material as THREE.MeshBasicMaterial;
          if (obs.kind === 'ramp') {
            mat.color.setHex(pulse ? 0x7dd3fc : 0x0284c7);
          } else {
            mat.color.setHex(pulse ? 0xfef08a : 0xd97706);
          }
        }
      }

      const dz = Math.abs(obs.mesh.position.z);
      const dx = Math.abs(obs.mesh.position.x - player.x);

      if (obs.kind === 'ramp') {
        if (dz < obs.depth * 0.5 + 0.55 && dx < obs.width * 0.5 + player.width * 0.35) {
          const t = THREE.MathUtils.clamp(
            (obs.mesh.position.z + obs.depth * 0.5) / obs.depth,
            0,
            1
          );
          const rampY = t * obs.roofY;

          if (player.y + 1.5 >= rampY) {
            result.groundY = Math.max(result.groundY, rampY);
          } else if (turboActive) {
            this.scene.remove(obs.mesh);
            this.obstacles.splice(i, 1);
            result.bonusPoints += 75;
            result.bonusText = '☕ TURBO SMASH +75!';
            continue;
          } else {
            result.hitLabel = 'Ramp Side Wall';
          }
        }
      } else if (obs.roofY > 0) {
        if (dz < obs.depth * 0.5 + 0.52 && dx < obs.width * 0.5 + player.width * 0.35) {
          const onOrAboveRoof = player.y >= obs.roofY - 0.72;

          if (onOrAboveRoof) {
            result.groundY = Math.max(result.groundY, obs.roofY);
            if (!obs.walkedOn && Math.abs(player.y - obs.roofY) < 0.85) {
              obs.walkedOn = true;
              obs.dodged = true;
              result.bonusPoints += obs.kind === 'bus' ? 60 : 50;
              result.bonusText = obs.kind === 'bus' ? '🚌 BUS ROOF HOP +60!' : '🛺 AUTO HOP +50!';
            }
          } else if (turboActive) {
            this.scene.remove(obs.mesh);
            this.obstacles.splice(i, 1);
            result.bonusPoints += 75;
            result.bonusText = '☕ TURBO SMASH +75!';
            continue;
          } else {
            result.hitLabel = obs.label;
          }
        }
      } else if (dz < obs.depth * 0.5 + 0.45 && dx < obs.width * 0.5 + player.width * 0.4) {
        const clearedOver = player.y >= obs.height - 0.15;
        const clearedUnder =
          obs.bottomClearance > 0 && player.y + player.height <= obs.bottomClearance;

        if (!clearedOver && !clearedUnder) {
          if (turboActive) {
            this.scene.remove(obs.mesh);
            this.obstacles.splice(i, 1);
            result.bonusPoints += 75;
            result.bonusText = '☕ TURBO SMASH +75!';
            continue;
          } else if (obs.kind === 'puddle') {
            if (!obs.dodged) {
              obs.dodged = true;
              result.puddleSplashed = true;
            }
          } else {
            result.hitLabel = obs.label;
          }
        } else if (!obs.dodged) {
          obs.dodged = true;
          result.bonusPoints += 50;
          result.bonusText = clearedUnder ? 'SLIDE BONUS +50!' : 'JUMP BONUS +50!';
        }
      }

      if (obs.mesh.position.z > 20) {
        this.scene.remove(obs.mesh);
        this.obstacles.splice(i, 1);
      }
    }

    for (let i = this.collectibles.length - 1; i >= 0; i--) {
      const col = this.collectibles[i];
      col.mesh.position.z += speed * dt;
      col.mesh.rotation.y += dt * (col.kind === 'surfboard' ? 2.6 : 3.2);
      col.mesh.position.y = col.baseY + Math.sin(this.elapsed * 4.5 + col.phase) * 0.14;

      if (col.steamPuffs) {
        for (let s = 0; s < col.steamPuffs.length; s++) {
          const puff = col.steamPuffs[s];
          const cycle = (this.elapsed * 1.4 + s * 0.33 + col.phase) % 1;
          puff.position.y = 1.6 + cycle * 0.7;
          puff.scale.setScalar(0.65 + cycle * 0.7);
        }
      }

      if (!col.collected) {
        const dz = Math.abs(col.mesh.position.z);
        const dx = Math.abs(col.mesh.position.x - player.x);
        const dy = Math.abs(player.y + 1.0 - (col.baseY + 1.05));
        const reach = col.kind === 'surfboard' ? 1.55 : 1.15;
        if (dz < 1.45 && dx < reach && dy < 1.55) {
          col.collected = true;
          this.scene.remove(col.mesh);
          this.collectibles.splice(i, 1);
          if (col.kind === 'coin') result.coinsCollected += 1;
          else if (col.kind === 'coffee') result.coffeeCollected = true;
          else result.surfboardCollected = true;
          continue;
        }
      }

      if (col.mesh.position.z > 14) {
        this.scene.remove(col.mesh);
        this.collectibles.splice(i, 1);
      }
    }

    return result;
  }

  public clearZone(centerZ: number, halfSpan: number): void {
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      if (Math.abs(this.obstacles[i].mesh.position.z - centerZ) < halfSpan) {
        this.scene.remove(this.obstacles[i].mesh);
        this.obstacles.splice(i, 1);
      }
    }
    this.spawnDistRemaining = Math.max(this.spawnDistRemaining, 24);
  }
}