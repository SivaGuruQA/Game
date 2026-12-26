import * as THREE from 'three';
import { ROAD_HALF_WIDTH } from './routes';
import { PlayerHitbox } from './player';

type CrashPhase = 'idle' | 'incoming' | 'falling' | 'crashed';

export interface MetroCrashResult {
  hitLabel: string | null;
  bonusPoints: number;
  bonusText: string | null;
  eventText: string | null;
  cameraShake: number;
  /** Non-null on the frame the train lands so obstacles.ts can clear overlapping traffic */
  clearZoneZ: number | null;
}

interface DebrisPiece {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
}

export class MetroCrashSystem {
  private readonly scene: THREE.Scene;

  private enabled = false;
  private phase: CrashPhase = 'idle';
  private nextEventTimer = 10; // First asteroid strikes 10s into a Metro route run
  private phaseTimer = 0;
  private crashZ = -90;
  private clearedByPlayer = false;
  private elapsed = 0;

  private readonly INCOMING_DURATION = 0.85;
  private readonly FALL_DURATION = 0.65;
  private readonly TRACK_X = -(ROAD_HALF_WIDTH + 8.5);
  private readonly TRACK_Y = 10.4;

  // Asteroid + flaming tail
  private readonly asteroidGroup = new THREE.Group();
  private readonly asteroidRock: THREE.Mesh;
  private readonly asteroidStart = new THREE.Vector3();
  private readonly impactPoint = new THREE.Vector3();

  // Falling / crashed CMRL Metro coach
  private readonly coachGroup = new THREE.Group();
  private readonly coachTilt = new THREE.Group();
  private readonly wreckFlames: THREE.Mesh[] = [];
  private readonly scorchMark: THREE.Mesh;

  // Mid-air & road-slam explosion pool
  private readonly explosionGroup = new THREE.Group();
  private readonly fireball: THREE.Mesh;
  private readonly shockwave: THREE.Mesh;
  private readonly debris: DebrisPiece[] = [];
  private explosionAge = 99;

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // 1. Asteroid & glowing plasma tail
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x3b1d14,
      emissive: 0xea580c,
      emissiveIntensity: 0.75,
      roughness: 0.85,
    });
    this.asteroidRock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.45, 1), rockMat);
    this.asteroidGroup.add(this.asteroidRock);

    const core = new THREE.Mesh(
      new THREE.SphereGeometry(1.15, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.55 })
    );
    this.asteroidGroup.add(core);

    const outerTailGeo = new THREE.ConeGeometry(1.65, 12, 10, 1, true);
    outerTailGeo.rotateX(-Math.PI / 2);
    outerTailGeo.translate(0, 0, -6.2);
    const outerTail = new THREE.Mesh(
      outerTailGeo,
      new THREE.MeshBasicMaterial({
        color: 0xf97316,
        transparent: true,
        opacity: 0.6,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.asteroidGroup.add(outerTail);

    const innerTailGeo = new THREE.ConeGeometry(0.85, 8.5, 8, 1, true);
    innerTailGeo.rotateX(-Math.PI / 2);
    innerTailGeo.translate(0, 0, -4.4);
    const innerTail = new THREE.Mesh(
      innerTailGeo,
      new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.asteroidGroup.add(innerTail);

    this.asteroidGroup.visible = false;
    this.scene.add(this.asteroidGroup);

    // 2. CMRL Metro Coach (rides the elevated track on the left, crashes sideways across road)
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.45,
      roughness: 0.35,
    });
    const blueStripeMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4 });
    const winMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      metalness: 0.7,
      roughness: 0.2,
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });

    const hull = new THREE.Mesh(new THREE.BoxGeometry(2.05, 1.75, 11.8), bodyMat);
    hull.castShadow = true;
    hull.receiveShadow = true;
    this.coachTilt.add(hull);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.12, 0.38, 11.84), blueStripeMat);
    stripe.position.y = -0.25;
    this.coachTilt.add(stripe);

    for (let z = -4.2; z <= 4.2; z += 2.1) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.56, 1.45), winMat);
      win.position.set(0, 0.3, z);
      this.coachTilt.add(win);
    }

    const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.65, 0.12), winMat);
    frontGlass.position.set(0, 0.25, 5.92);
    this.coachTilt.add(frontGlass);

    for (const sx of [-0.62, 0.62]) {
      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.18, 0.1),
        new THREE.MeshBasicMaterial({ color: 0xfef08a })
      );
      lamp.position.set(sx, -0.42, 5.93);
      this.coachTilt.add(lamp);
    }

    const bogie = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.32, 9.8), darkMat);
    bogie.position.y = -0.95;
    this.coachTilt.add(bogie);

    const flameMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.85,
    });
    for (const fz of [-3.4, 0, 3.2]) {
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.15, 7), flameMat);
      flame.position.set(0, 1.15, fz);
      flame.visible = false;
      this.coachTilt.add(flame);
      this.wreckFlames.push(flame);
    }

    this.coachGroup.add(this.coachTilt);
    this.coachGroup.visible = false;
    this.scene.add(this.coachGroup);

    this.scorchMark = new THREE.Mesh(
      new THREE.CircleGeometry(4.4, 20),
      new THREE.MeshBasicMaterial({
        color: 0x0f172a,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      })
    );
    this.scorchMark.rotation.x = -Math.PI / 2;
    this.scorchMark.scale.set(1.5, 0.55, 1);
    this.scorchMark.position.y = 0.09;
    this.scorchMark.visible = false;
    this.scene.add(this.scorchMark);

    // 3. Explosion fireball, shockwave ring & glowing debris chunks
    this.fireball = new THREE.Mesh(
      new THREE.SphereGeometry(1.8, 14, 12),
      new THREE.MeshBasicMaterial({
        color: 0xf97316,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      })
    );
    this.explosionGroup.add(this.fireball);

    this.shockwave = new THREE.Mesh(
      new THREE.RingGeometry(1.2, 2.2, 24),
      new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.explosionGroup.add(this.shockwave);

    const debrisGeo = new THREE.BoxGeometry(0.45, 0.35, 0.5);
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xfb923c : i % 3 === 0 ? 0xfef08a : 0x38bdf8,
      });
      const mesh = new THREE.Mesh(debrisGeo, mat);
      this.explosionGroup.add(mesh);
      this.debris.push({
        mesh,
        vel: new THREE.Vector3(),
        spin: new THREE.Vector3(),
      });
    }

    this.explosionGroup.visible = false;
    this.scene.add(this.explosionGroup);
  }

  /** Enable only on routes that have an elevated CMRL Metro track (e.g., Anna Salai) */
  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.reset();
    }
  }

  public reset(): void {
    this.phase = 'idle';
    this.nextEventTimer = 10;
    this.phaseTimer = 0;
    this.clearedByPlayer = false;
    this.explosionAge = 99;
    this.asteroidGroup.visible = false;
    this.coachGroup.visible = false;
    this.scorchMark.visible = false;
    this.explosionGroup.visible = false;
    for (const f of this.wreckFlames) f.visible = false;
  }

  /** Launch an Asteroid Metro Crash (manual = true when pressing M key) */
  public triggerNow(currentSpeed: number, manual = false): string | null {
    if (!this.enabled) {
      return manual ? '🚇 Metro & Asteroid crash only happens on Anna Salai!' : null;
    }
    if (this.phase !== 'idle') return null;

    this.phase = 'incoming';
    this.phaseTimer = 0;
    this.clearedByPlayer = false;

    const totalAnimSec = this.INCOMING_DURATION + this.FALL_DURATION;
    this.crashZ = THREE.MathUtils.clamp(-42 - currentSpeed * totalAnimSec, -125, -74);

    this.asteroidStart.set(22, 34, this.crashZ - 24);
    this.impactPoint.set(this.TRACK_X, this.TRACK_Y, this.crashZ);

    this.asteroidGroup.position.copy(this.asteroidStart);
    this.asteroidGroup.lookAt(this.impactPoint);
    this.asteroidGroup.visible = true;

    this.coachGroup.position.set(this.TRACK_X, this.TRACK_Y, this.crashZ);
    this.coachGroup.rotation.set(0, 0, 0);
    this.coachTilt.rotation.set(0, 0, 0);
    this.coachGroup.visible = true;
    this.scorchMark.visible = false;
    for (const f of this.wreckFlames) f.visible = false;

    return '☄️ ASTEROID INCOMING ON CMRL METRO!';
  }

  private spawnExplosion(x: number, y: number, z: number): void {
    this.explosionGroup.position.set(x, y, z);
    this.explosionGroup.visible = true;
    this.explosionAge = 0;
    this.fireball.scale.setScalar(1);
    this.shockwave.scale.setScalar(1);

    for (const piece of this.debris) {
      piece.mesh.position.set(0, 0, 0);
      piece.mesh.scale.setScalar(1);
      piece.vel.set(
        (Math.random() - 0.5) * 20,
        4 + Math.random() * 14,
        (Math.random() - 0.5) * 16
      );
      piece.spin.set(Math.random() * 8, Math.random() * 8, Math.random() * 8);
    }
  }

  private updateExplosion(dt: number, speed: number): void {
    if (!this.explosionGroup.visible) return;

    this.explosionAge += dt;
    this.explosionGroup.position.z += speed * dt;

    const progress = this.explosionAge / 0.9;
    if (progress >= 1) {
      this.explosionGroup.visible = false;
      return;
    }

    const fbScale = 1 + progress * 4.5;
    this.fireball.scale.setScalar(fbScale);
    (this.fireball.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.88 * (1 - progress));

    const ringScale = 1 + progress * 7.5;
    this.shockwave.scale.setScalar(ringScale);
    (this.shockwave.material as THREE.MeshBasicMaterial).opacity = Math.max(
      0,
      0.85 * (1 - progress)
    );

    for (const piece of this.debris) {
      piece.vel.y -= 28 * dt;
      piece.mesh.position.addScaledVector(piece.vel, dt);
      piece.mesh.rotation.x += piece.spin.x * dt;
      piece.mesh.rotation.y += piece.spin.y * dt;
      piece.mesh.scale.setScalar(Math.max(0.05, 1 - progress));
    }
  }

  public update(
    dt: number,
    speed: number,
    player: PlayerHitbox,
    turboActive: boolean
  ): MetroCrashResult {
    this.elapsed += dt;

    const result: MetroCrashResult = {
      hitLabel: null,
      bonusPoints: 0,
      bonusText: null,
      eventText: null,
      cameraShake: 0,
      clearZoneZ: null,
    };

    if (!this.enabled) return result;

    this.updateExplosion(dt, speed);

    if (this.phase === 'idle') {
      this.nextEventTimer -= dt;
      if (this.nextEventTimer <= 0) {
        result.eventText = this.triggerNow(speed, false);
      }
      return result;
    }

    this.crashZ += speed * dt;
    this.phaseTimer += dt;

    if (this.phase === 'incoming') {
      const t = Math.min(1, this.phaseTimer / this.INCOMING_DURATION);

      this.impactPoint.set(this.TRACK_X, this.TRACK_Y, this.crashZ);
      this.asteroidStart.z = this.crashZ - 24;

      this.asteroidGroup.position.lerpVectors(this.asteroidStart, this.impactPoint, t);
      this.asteroidGroup.lookAt(this.impactPoint);
      this.asteroidRock.rotation.z += dt * 9;

      this.coachGroup.position.set(this.TRACK_X, this.TRACK_Y, this.crashZ);

      if (t >= 1) {
        this.phase = 'falling';
        this.phaseTimer = 0;
        this.asteroidGroup.visible = false;
        this.spawnExplosion(this.TRACK_X, this.TRACK_Y, this.crashZ);
        result.cameraShake = 0.45;
        result.clearZoneZ = this.crashZ;
        for (const f of this.wreckFlames) f.visible = true;
      }
      return result;
    }

    if (this.phase === 'falling') {
      const t = Math.min(1, this.phaseTimer / this.FALL_DURATION);

      const x = THREE.MathUtils.lerp(this.TRACK_X, 0, t);
      const y = THREE.MathUtils.lerp(this.TRACK_Y, 0.85, t * t) + Math.sin(t * Math.PI) * 2.2;

      this.coachGroup.position.set(x, y, this.crashZ);
      this.coachGroup.rotation.y = THREE.MathUtils.lerp(0, Math.PI / 2, t);
      this.coachTilt.rotation.z = THREE.MathUtils.lerp(0, 0.36, t);

      if (t >= 1) {
        this.phase = 'crashed';
        this.phaseTimer = 0;
        this.scorchMark.position.set(0, 0.09, this.crashZ);
        this.scorchMark.visible = true;
        this.spawnExplosion(0, 1.1, this.crashZ);
        result.cameraShake = 0.55;
        result.clearZoneZ = this.crashZ;
        result.eventText = '🚇 METRO DERAILED ON ROAD! JUMP IT!';
      }
      return result;
    }

    // Phase: 'crashed' — wrecked CMRL coach lies sideways across all 3 lanes
    this.coachGroup.position.set(0, 0.85, this.crashZ);
    this.scorchMark.position.z = this.crashZ;

    for (let i = 0; i < this.wreckFlames.length; i++) {
      const f = this.wreckFlames[i];
      const pulse = 0.8 + Math.sin(this.elapsed * 18 + i * 2.1) * 0.3;
      f.scale.set(0.9, pulse, 0.9);
    }

    const dz = Math.abs(this.crashZ);
    if (dz < 1.55) {
      const jumpedOver = player.y >= 1.25;
      if (jumpedOver) {
        if (!this.clearedByPlayer) {
          this.clearedByPlayer = true;
          result.bonusPoints = 150;
          result.bonusText = '☄️ METRO LEAP +150!';
        }
      } else if (turboActive) {
        this.clearedByPlayer = true;
        this.coachGroup.visible = false;
        this.scorchMark.visible = false;
        this.spawnExplosion(player.x, 1.2, this.crashZ);
        result.cameraShake = 0.4;
        result.bonusPoints = 150;
        result.bonusText = '☕ METRO TURBO SMASH +150!';
      } else {
        result.hitLabel = '☄️ Derailed CMRL Metro Coach (Jump Over It!)';
      }
    }

    if (this.crashZ > 18) {
      this.phase = 'idle';
      this.nextEventTimer = 20 + Math.random() * 7;
      this.coachGroup.visible = false;
      this.scorchMark.visible = false;
      for (const f of this.wreckFlames) f.visible = false;
    }

    return result;
  }
}