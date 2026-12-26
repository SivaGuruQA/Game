import * as THREE from 'three';
import { ROAD_HALF_WIDTH } from './routes';
import { MapStyle } from './terrain';

export interface MonsoonUpdateResult {
  floodDanger: number;
  stormIntensity: number;
  floodActive: boolean;
  stormJustStarted: boolean;
  sweptAway: boolean;
  weatherLabel: string;
  eventText: string | null;
  highGroundPoints: number;
}

interface ThemeColors {
  sky: number;
  fog: number;
  hemiIntensity: number;
  sunIntensity: number;
}

const BASE_THEMES: Record<MapStyle, ThemeColors> = {
  street: { sky: 0x38bdf8, fog: 0x38bdf8, hemiIntensity: 0.95, sunIntensity: 1.25 },
  satellite: { sky: 0x60a5fa, fog: 0x60a5fa, hemiIntensity: 0.95, sunIntensity: 1.25 },
  night: { sky: 0x0f172a, fog: 0x0f172a, hemiIntensity: 0.55, sunIntensity: 0.7 },
};

const CYBER_THEME: ThemeColors = {
  sky: 0x070417,
  fog: 0x1b0b38,
  hemiIntensity: 0.75,
  sunIntensity: 0.95,
};

const STORM_SKY = new THREE.Color(0x1e293b);
const STORM_FOG = new THREE.Color(0x334155);
const CYBER_STORM_SKY = new THREE.Color(0x0c0a24);
const CYBER_STORM_FOG = new THREE.Color(0x1e1b4b);
const LIGHTNING_COLOR = new THREE.Color(0xe0f2fe);

export class MonsoonSystem {
  private readonly scene: THREE.Scene;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;

  private baseStyle: MapStyle = 'street';
  private cyberMode = false;
  private readonly baseSkyColor = new THREE.Color(BASE_THEMES.street.sky);
  private readonly baseFogColor = new THREE.Color(BASE_THEMES.street.fog);
  private readonly workingSky = new THREE.Color();
  private readonly workingFog = new THREE.Color();

  private readonly rainCount = 460;
  private readonly rainPositions: Float32Array;
  private readonly rainGeo: THREE.BufferGeometry;
  private readonly rainMat: THREE.LineBasicMaterial;
  private readonly rainLines: THREE.LineSegments;

  private readonly floodGroup = new THREE.Group();
  private readonly foamBlobs: THREE.Mesh[] = [];
  private readonly streetWaterMat: THREE.MeshStandardMaterial;
  private readonly streetWaterMesh: THREE.Mesh;

  private elapsed = 0;
  private cycleTimer = 0;
  private inStorm = false;
  private stormIntensity = 0;
  private floodDanger = 0;
  private lightningTimer = 4;
  private lightningFlash = 0;

  private readonly CLEAR_DURATION = 16;
  private readonly STORM_DURATION = 20;

  constructor(
    scene: THREE.Scene,
    hemiLight: THREE.HemisphereLight,
    sunLight: THREE.DirectionalLight
  ) {
    this.scene = scene;
    this.hemiLight = hemiLight;
    this.sunLight = sunLight;

    this.rainPositions = new Float32Array(this.rainCount * 6);
    for (let i = 0; i < this.rainCount; i++) {
      this.respawnDrop(i, true);
    }
    this.rainGeo = new THREE.BufferGeometry();
    this.rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(this.rainGeo, this.rainMat);
    this.rainLines.frustumCulled = false;
    this.rainLines.visible = false;
    this.scene.add(this.rainLines);

    const waterWidth = ROAD_HALF_WIDTH * 2 + 5.5;
    const waveMat = new THREE.MeshStandardMaterial({
      color: 0x0e7490,
      roughness: 0.22,
      metalness: 0.3,
      transparent: true,
      opacity: 0.9,
    });

    const crest = new THREE.Mesh(
      new THREE.CylinderGeometry(0.85, 1.05, waterWidth, 14),
      waveMat
    );
    crest.rotation.z = Math.PI / 2;
    crest.position.set(0, 0.72, 0);
    this.floodGroup.add(crest);

    const trailingWater = new THREE.Mesh(
      new THREE.PlaneGeometry(waterWidth + 4, 28),
      waveMat
    );
    trailingWater.rotation.x = -Math.PI / 2;
    trailingWater.position.set(0, 0.68, 14);
    this.floodGroup.add(trailingWater);

    const foamMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.85,
    });
    const foamCount = 11;
    for (let i = 0; i < foamCount; i++) {
      const t = i / (foamCount - 1);
      const blob = new THREE.Mesh(new THREE.SphereGeometry(0.62, 8, 6), foamMat);
      blob.scale.set(1.45, 0.55, 0.85);
      blob.position.set((t - 0.5) * (waterWidth - 1.2), 1.05, -0.58);
      this.floodGroup.add(blob);
      this.foamBlobs.push(blob);
    }

    this.floodGroup.position.set(0, 0, 11);
    this.floodGroup.visible = false;
    this.scene.add(this.floodGroup);

    this.streetWaterMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      roughness: 0.12,
      metalness: 0.55,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.streetWaterMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2, 190),
      this.streetWaterMat
    );
    this.streetWaterMesh.rotation.x = -Math.PI / 2;
    this.streetWaterMesh.position.set(0, 0.08, -75);
    this.streetWaterMesh.visible = false;
    this.scene.add(this.streetWaterMesh);
  }

  private respawnDrop(index: number, randomY: boolean): void {
    const i6 = index * 6;
    const x = (Math.random() - 0.5) * 34;
    const y = randomY ? Math.random() * 22 : 18 + Math.random() * 6;
    const z = -55 + Math.random() * 68;

    this.rainPositions[i6] = x;
    this.rainPositions[i6 + 1] = y;
    this.rainPositions[i6 + 2] = z;

    this.rainPositions[i6 + 3] = x - 0.16;
    this.rainPositions[i6 + 4] = y - 1.15;
    this.rainPositions[i6 + 5] = z + 0.14;
  }

  public setBaseTheme(style: MapStyle): void {
    this.baseStyle = style;
    this.syncBaseColors();
    this.applyAtmosphere();
  }

  public setCyberMode(enabled: boolean): void {
    this.cyberMode = enabled;
    this.syncBaseColors();
    this.applyAtmosphere();
  }

  private syncBaseColors(): void {
    const activeTheme = this.cyberMode ? CYBER_THEME : BASE_THEMES[this.baseStyle];
    this.baseSkyColor.setHex(activeTheme.sky);
    this.baseFogColor.setHex(activeTheme.fog);
    this.rainMat.color.setHex(this.cyberMode ? 0x67e8f9 : 0xbae6fd);
  }

  public reset(): void {
    this.cycleTimer = 0;
    this.inStorm = false;
    this.stormIntensity = 0;
    this.floodDanger = 0;
    this.lightningTimer = 3.5;
    this.lightningFlash = 0;
    this.floodGroup.visible = false;
    this.floodGroup.position.z = 11;
    this.rainLines.visible = false;
    this.streetWaterMesh.visible = false;
    this.applyAtmosphere();
  }

  public triggerStormNow(): boolean {
    if (this.inStorm) return false;
    this.inStorm = true;
    this.cycleTimer = 0;
    this.floodDanger = Math.max(this.floodDanger, 28);
    return true;
  }

  public triggerPuddleSurge(): void {
    this.floodDanger = Math.min(100, this.floodDanger + 34);
  }

  public pushFloodBack(amount: number): void {
    this.floodDanger = Math.max(0, this.floodDanger - amount);
  }

  private applyAtmosphere(): void {
    const base = this.cyberMode ? CYBER_THEME : BASE_THEMES[this.baseStyle];
    const targetStormSky = this.cyberMode ? CYBER_STORM_SKY : STORM_SKY;
    const targetStormFog = this.cyberMode ? CYBER_STORM_FOG : STORM_FOG;
    const s = this.stormIntensity;

    this.workingSky.copy(this.baseSkyColor).lerp(targetStormSky, s * 0.85);
    this.workingFog.copy(this.baseFogColor).lerp(targetStormFog, s * 0.85);

    if (this.lightningFlash > 0) {
      this.workingSky.lerp(LIGHTNING_COLOR, this.lightningFlash * 0.72);
      this.workingFog.lerp(LIGHTNING_COLOR, this.lightningFlash * 0.5);
    }

    this.scene.background = this.workingSky;
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.copy(this.workingFog);
      const baseNear = this.cyberMode ? 48 : this.baseStyle === 'night' ? 45 : 55;
      const baseFar = this.cyberMode ? 175 : this.baseStyle === 'night' ? 145 : 165;
      this.scene.fog.near = THREE.MathUtils.lerp(baseNear, 28, s);
      this.scene.fog.far = THREE.MathUtils.lerp(baseFar, 125, s);
    }

    this.hemiLight.intensity =
      THREE.MathUtils.lerp(base.hemiIntensity, 0.55, s) + this.lightningFlash * 1.4;
    this.sunLight.intensity =
      THREE.MathUtils.lerp(base.sunIntensity, 0.45, s) + this.lightningFlash * 2.2;
  }

  public updateIdle(dt: number): void {
    this.elapsed += dt;
    this.stormIntensity = Math.max(0, this.stormIntensity - dt * 0.6);
    this.lightningFlash = Math.max(0, this.lightningFlash - dt * 5);
    this.floodGroup.visible = false;
    this.rainLines.visible = this.stormIntensity > 0.03;
    this.streetWaterMesh.visible = this.stormIntensity > 0.05;
    this.applyAtmosphere();
  }

  public update(
    dt: number,
    speed: number,
    playerY: number,
    turboActive: boolean,
    isSurfing = false
  ): MonsoonUpdateResult {
    this.elapsed += dt;
    this.cycleTimer += dt;

    let eventText: string | null = null;
    let stormJustStarted = false;

    if (!this.inStorm && this.cycleTimer >= this.CLEAR_DURATION) {
      this.inStorm = true;
      this.cycleTimer = 0;
      stormJustStarted = true;
      eventText = '⛈️ FLOOD SURGE! GRAB A 🏄 SURFBOARD OR CLIMB BUS ROOFS!';
    } else if (this.inStorm && this.cycleTimer >= this.STORM_DURATION) {
      this.inStorm = false;
      this.cycleTimer = 0;
      eventText = '✨ MONSOON CLEARING!';
    }

    const targetStorm = this.inStorm ? 1 : 0;
    this.stormIntensity = THREE.MathUtils.lerp(
      this.stormIntensity,
      targetStorm,
      Math.min(1, dt * 0.8)
    );

    if (this.stormIntensity > 0.55) {
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.lightningFlash = 1.0;
        this.lightningTimer = 3.2 + Math.random() * 4.8;
      }
    }
    this.lightningFlash = Math.max(0, this.lightningFlash - dt * 5.2);

    if (this.stormIntensity > 0.03) {
      this.rainLines.visible = true;
      this.rainMat.opacity = this.stormIntensity * 0.55;

      const fallDy = 36 * dt;
      const windDx = 4.5 * dt;
      const moveDz = speed * 0.45 * dt;

      for (let i = 0; i < this.rainCount; i++) {
        const i6 = i * 6;
        const x = this.rainPositions[i6] - windDx;
        const y = this.rainPositions[i6 + 1] - fallDy;
        const z = this.rainPositions[i6 + 2] + moveDz;

        if (y < 0 || z > 14) {
          this.respawnDrop(i, false);
        } else {
          this.rainPositions[i6] = x;
          this.rainPositions[i6 + 1] = y;
          this.rainPositions[i6 + 2] = z;
          this.rainPositions[i6 + 3] = x - 0.16;
          this.rainPositions[i6 + 4] = y - 1.15;
          this.rainPositions[i6 + 5] = z + 0.14;
        }
      }
      (this.rainGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    } else {
      this.rainLines.visible = false;
    }

    this.streetWaterMesh.visible = this.stormIntensity > 0.05 || this.floodDanger > 10;
    this.streetWaterMat.opacity = Math.max(
      this.stormIntensity * 0.36,
      (this.floodDanger / 100) * 0.25
    );

    const onHighGround = playerY > 1.35;
    let highGroundPoints = 0;

    if (turboActive) {
      this.floodDanger = Math.max(0, this.floodDanger - 28 * dt);
    } else if (isSurfing) {
      this.floodDanger = Math.max(0, this.floodDanger - 12 * dt);
      highGroundPoints = 35 * dt;
    } else if (onHighGround) {
      this.floodDanger = Math.max(0, this.floodDanger - 14 * dt);
      if (this.stormIntensity > 0.35 || this.floodDanger > 10) {
        highGroundPoints = 30 * dt;
      }
    } else if (this.inStorm) {
      this.floodDanger = Math.min(100, this.floodDanger + 4.8 * dt);
    } else {
      this.floodDanger = Math.max(0, this.floodDanger - 3.6 * dt);
    }

    if (this.floodDanger > 3) {
      this.floodGroup.visible = true;
      const targetZ = THREE.MathUtils.lerp(9.6, 0.75, this.floodDanger / 100);
      this.floodGroup.position.z = THREE.MathUtils.lerp(
        this.floodGroup.position.z,
        targetZ,
        Math.min(1, dt * 6)
      );
      this.floodGroup.position.y = Math.sin(this.elapsed * 6.5) * 0.08;

      for (let i = 0; i < this.foamBlobs.length; i++) {
        const blob = this.foamBlobs[i];
        blob.position.y = 1.0 + Math.sin(this.elapsed * 9 + i * 0.9) * 0.14;
        blob.scale.y = 0.5 + Math.cos(this.elapsed * 7 + i) * 0.12;
      }
    } else {
      this.floodGroup.visible = false;
    }

    this.applyAtmosphere();

    const weatherLabel =
      this.stormIntensity > 0.45
        ? '⛈️ Monsoon'
        : this.stormIntensity > 0.1
        ? '🌦️ Drizzle'
        : this.cyberMode
        ? '🌃 Cyber Night'
        : '☀️ Clear';

    return {
      floodDanger: this.floodDanger,
      stormIntensity: this.stormIntensity,
      floodActive: this.inStorm || this.floodDanger > 15,
      stormJustStarted,
      sweptAway: this.floodDanger >= 100 && !onHighGround && !turboActive && !isSurfing,
      weatherLabel,
      eventText,
      highGroundPoints,
    };
  }
}