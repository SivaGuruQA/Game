import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { LANE_POSITIONS } from './routes';

export interface PlayerHitbox {
  x: number;
  y: number;
  width: number;
  height: number;
  isJumping: boolean;
  isSliding: boolean;
}

type AnimName = 'run' | 'jump' | 'slide' | 'surf';

const COLOR_CRUISE_DECK = new THREE.Color(0x06b6d4);
const COLOR_CRUISE_GLOW = new THREE.Color(0x22d3ee);
const COLOR_CRUISE_STRIPE = new THREE.Color(0xec4899);

const COLOR_TRICK_DECK = new THREE.Color(0xa855f7);
const COLOR_TRICK_GLOW = new THREE.Color(0xf472b6);
const COLOR_TRICK_STRIPE = new THREE.Color(0xfef08a);

const COLOR_GRIND_DECK = new THREE.Color(0xea580c);
const COLOR_GRIND_GLOW = new THREE.Color(0xfacc15);
const COLOR_GRIND_STRIPE = new THREE.Color(0xfef08a);

const COLOR_TURBO_DECK = new THREE.Color(0xf59e0b);
const COLOR_TURBO_GLOW = new THREE.Color(0x38bdf8);

export class PlayerController {
  public readonly group = new THREE.Group();
  private readonly runnerPivot = new THREE.Group();

  private currentLane = 1; // 0 = left, 1 = center, 2 = right
  private targetX:number = LANE_POSITIONS[1];
  private posY = 0;
  private velY = 0;

  private isJumping = false;
  private isSliding = false;
  private isSurfing = false;
  private isTurbo = false;
  private isFirstPerson = false;
  private pendingSlide = false;
  private slideTimer = 0;

  private elapsed = 0;
  private runPhase = 0;
  private hasCustomModel = false;
  private mixer: THREE.AnimationMixer | null = null;
  private actions: Partial<Record<AnimName, THREE.AnimationAction>> = {};
  private activeActionName: AnimName | '' = '';

  // Hoverboard animation & trick state
  private surfDeployProgress = 0;
  private kickflipTimer = 0;
  private readonly KICKFLIP_DURATION = 0.56;
  private trickDirection = 1;

  // Fallback box runner
  private bodyGroup = new THREE.Group();
  private leftLeg = new THREE.Mesh();
  private rightLeg = new THREE.Mesh();
  private leftArm = new THREE.Mesh();
  private rightArm = new THREE.Mesh();
  private shieldMesh: THREE.Mesh;

  // Dynamic 3D Cyberpunk Hoverboard parts
  private surfboardGroup: THREE.Group;
  private boardDeckPivot = new THREE.Group();
  private boardDeckMat!: THREE.MeshStandardMaterial;
  private boardStripeMat!: THREE.MeshBasicMaterial;
  private boardUnderglowMat!: THREE.MeshBasicMaterial;
  private thrusterFlameMat!: THREE.MeshBasicMaterial;
  private leftWing!: THREE.Mesh;
  private rightWing!: THREE.Mesh;
  private thrusterFlames: THREE.Mesh[] = [];
  private surfWakes: THREE.Mesh[] = [];

  private readonly GRAVITY = -38;
  private readonly JUMP_VEL = 14.8;
  private readonly SLIDE_DURATION = 0.65;

  constructor(scene: THREE.Scene) {
    this.buildFallbackRunner();
    this.group.add(this.runnerPivot);

    this.shieldMesh = this.buildShieldBubble();
    this.group.add(this.shieldMesh);

    this.surfboardGroup = this.buildSurfboard();
    this.group.add(this.surfboardGroup);

    scene.add(this.group);

    this.loadMixamoCharacter('/models/Character.fbx', true);
  }

  private buildShieldBubble(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(1.35, 18, 14);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.25,
      wireframe: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 1.05;
    mesh.visible = false;
    return mesh;
  }

  private buildSurfboard(): THREE.Group {
    const root = new THREE.Group();
    this.boardDeckPivot = new THREE.Group();

    const boardShape = new THREE.Shape();
    boardShape.moveTo(0, 1.38);
    boardShape.quadraticCurveTo(0.56, 0.55, 0.45, -0.75);
    boardShape.quadraticCurveTo(0.28, -1.22, 0, -1.2);
    boardShape.quadraticCurveTo(-0.28, -1.22, -0.45, -0.75);
    boardShape.quadraticCurveTo(-0.56, 0.55, 0, 1.38);

    const boardGeo = new THREE.ExtrudeGeometry(boardShape, {
      depth: 0.1,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.03,
      bevelSegments: 2,
    });
    boardGeo.rotateX(-Math.PI / 2);

    this.boardDeckMat = new THREE.MeshStandardMaterial({
      color: COLOR_CRUISE_DECK.clone(),
      emissive: 0x0e7490,
      emissiveIntensity: 0.65,
      roughness: 0.2,
      metalness: 0.6,
    });
    const deck = new THREE.Mesh(boardGeo, this.boardDeckMat);
    deck.position.y = 0.12;
    deck.castShadow = true;
    this.boardDeckPivot.add(deck);

    this.boardStripeMat = new THREE.MeshBasicMaterial({ color: COLOR_CRUISE_STRIPE.clone() });
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 2.08), this.boardStripeMat);
    stripe.position.set(0, 0.25, 0.04);
    this.boardDeckPivot.add(stripe);

    const wingGeo = new THREE.BoxGeometry(0.42, 0.05, 0.92);
    this.leftWing = new THREE.Mesh(wingGeo, this.boardStripeMat);
    this.leftWing.position.set(-0.46, 0.17, 0.22);
    this.leftWing.rotation.y = 0.24;
    this.boardDeckPivot.add(this.leftWing);

    this.rightWing = new THREE.Mesh(wingGeo, this.boardStripeMat);
    this.rightWing.position.set(0.46, 0.17, 0.22);
    this.rightWing.rotation.y = -0.24;
    this.boardDeckPivot.add(this.rightWing);

    const nozzleMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.8,
      roughness: 0.3,
    });
    this.thrusterFlameMat = new THREE.MeshBasicMaterial({
      color: COLOR_CRUISE_GLOW.clone(),
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });

    const flameGeo = new THREE.ConeGeometry(0.13, 0.85, 8);
    flameGeo.rotateX(Math.PI / 2);
    flameGeo.translate(0, 0, 0.42);

    for (const sx of [-0.22, 0.22]) {
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 0.22, 8), nozzleMat);
      nozzle.rotation.x = Math.PI / 2;
      nozzle.position.set(sx, 0.15, 1.12);
      this.boardDeckPivot.add(nozzle);

      const flame = new THREE.Mesh(flameGeo, this.thrusterFlameMat);
      flame.position.set(sx, 0.15, 1.2);
      this.boardDeckPivot.add(flame);
      this.thrusterFlames.push(flame);
    }

    root.add(this.boardDeckPivot);

    this.boardUnderglowMat = new THREE.MeshBasicMaterial({
      color: COLOR_CRUISE_GLOW.clone(),
      transparent: true,
      opacity: 0.46,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const underglow = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 2.7), this.boardUnderglowMat);
    underglow.rotation.x = -Math.PI / 2;
    underglow.position.set(0, 0.06, 0.05);
    root.add(underglow);

    const wakeMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    for (const sx of [-0.38, 0.38]) {
      const wake = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 2.3), wakeMat);
      wake.rotation.x = -Math.PI / 2;
      wake.rotation.z = sx > 0 ? -0.14 : 0.14;
      wake.position.set(sx, 0.1, 2.15);
      root.add(wake);
      this.surfWakes.push(wake);
    }

    root.visible = false;
    return root;
  }

  private loadMixamoCharacter(url: string, fallbackToRun: boolean): void {
    const loader = new FBXLoader();

    loader.load(
      url,
      (character) => {
        let meshCount = 0;

        character.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            meshCount++;
            const mesh = obj as THREE.Mesh;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.frustumCulled = false;

            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const mat of mats) {
              const m = mat as THREE.MeshStandardMaterial;
              if (m.opacity !== undefined && m.opacity < 0.15) {
                m.opacity = 1;
                m.transparent = false;
              }
              m.side = THREE.DoubleSide;
              m.needsUpdate = true;
            }
          }
        });

        if (meshCount === 0) {
          if (fallbackToRun) {
            this.loadMixamoCharacter('/models/Run.fbx', false);
          }
          return;
        }

        character.scale.setScalar(1);
        character.position.set(0, 0, 0);
        character.rotation.set(0, Math.PI, 0);
        character.updateMatrixWorld(true);

        const rawBox = new THREE.Box3().setFromObject(character);
        const rawHeight = rawBox.max.y - rawBox.min.y;
        const targetScale = rawHeight > 0.05 && rawHeight < 5000 ? 1.85 / rawHeight : 0.01;
        character.scale.setScalar(targetScale);
        character.updateMatrixWorld(true);

        const finalBox = new THREE.Box3().setFromObject(character);
        const center = finalBox.getCenter(new THREE.Vector3());
        if (Number.isFinite(finalBox.min.y) && Math.abs(finalBox.min.y) < 10) {
          character.position.y = -finalBox.min.y;
          character.position.x = -center.x;
          character.position.z = -center.z;
        }

        this.runnerPivot.remove(this.bodyGroup);
        this.runnerPivot.add(character);
        this.hasCustomModel = true;
        this.mixer = new THREE.AnimationMixer(character);

        this.loadAnimation(loader, 'run', '/models/Run.fbx', true);
        this.loadAnimation(loader, 'jump', '/models/Jump.fbx', false);
        this.loadAnimation(loader, 'slide', '/models/Slide.fbx', false);
        this.loadAnimation(loader, 'surf', '/models/Surf.fbx', true, true);
      },
      undefined,
      (err) => {
        console.warn(`[Player] Could not load ${url} — keeping fallback runner.`, err);
      }
    );
  }

  private loadAnimation(
    loader: FBXLoader,
    name: AnimName,
    url: string,
    loop: boolean,
    optional = false
  ): void {
    loader.load(
      url,
      (animFbx) => {
        if (!this.mixer || animFbx.animations.length === 0) return;
        const clip = animFbx.animations[0].clone();

        for (const track of clip.tracks) {
          if (track.name.toLowerCase().includes('hips.position')) {
            const vals = track.values;
            const startX = vals[0];
            const startZ = vals[2];
            for (let i = 0; i < vals.length; i += 3) {
              vals[i] = startX;
              vals[i + 2] = startZ;
            }
          }
        }

        const action = this.mixer.clipAction(clip);
        if (!loop) {
          action.setLoop(THREE.LoopOnce, 1);
          action.clampWhenFinished = true;
        }

        this.actions[name] = action;
        if (name === 'run' && !this.isSurfing) {
          this.playAnimation('run', true);
        } else if (name === 'surf' && this.isSurfing && !this.isJumping && !this.isSliding) {
          this.playAnimation('surf', true);
        }
      },
      undefined,
      (err) => {
        if (!optional) {
          console.warn(`[Player] Could not load animation ${url}:`, err);
        }
      }
    );
  }

  private playAnimation(name: AnimName, forceRestart = false): void {
    const next = this.actions[name];
    if (!next) return;
    if (name === this.activeActionName && !forceRestart) return;

    const fadeSec = 0.08;

    for (const [key, action] of Object.entries(this.actions)) {
      if (key !== name && action) {
        action.stopFading();
        if (action.isRunning() || action.getEffectiveWeight() > 0) {
          action.fadeOut(fadeSec);
        }
      }
    }

    const clipDuration = next.getClip().duration;
    let timeScale = 1;
    if (name === 'jump' && clipDuration > 0.1) {
      timeScale = THREE.MathUtils.clamp(clipDuration / 0.72, 1.0, 2.5);
    } else if (name === 'slide' && clipDuration > 0.1) {
      timeScale = THREE.MathUtils.clamp(clipDuration / this.SLIDE_DURATION, 1.0, 2.5);
    }

    next.stopFading();
    next.enabled = true;
    next.paused = false;
    next.reset();
    next.setEffectiveTimeScale(timeScale);
    next.setEffectiveWeight(1);
    next.fadeIn(fadeSec);
    next.play();

    this.activeActionName = name;
  }

  private playSurfOrRun(): void {
    if (this.isSurfing) {
      if (this.actions.surf) {
        this.playAnimation('surf', false);
      } else if (this.actions.run) {
        this.playAnimation('run', false);
        const runAction = this.actions.run;
        const clipDur = runAction.getClip().duration;
        runAction.time = clipDur * 0.14;
        runAction.setEffectiveTimeScale(0);
      }
    } else {
      this.playAnimation('run', false);
    }
  }

  private buildFallbackRunner(): void {
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xc68642, roughness: 0.65 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.55 });
    const shortsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
    const bagMat = new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.6 });

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.78, 0.36), shirtMat);
    torso.position.y = 1.25;
    torso.castShadow = true;
    this.bodyGroup.add(torso);

    const bag = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.54, 0.22), bagMat);
    bag.position.set(0, 1.28, 0.26);
    bag.castShadow = true;
    this.bodyGroup.add(bag);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 12), skinMat);
    head.position.y = 1.88;
    head.castShadow = true;
    this.bodyGroup.add(head);

    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.25, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.9 })
    );
    hair.position.y = 1.91;
    this.bodyGroup.add(hair);

    const legGeo = new THREE.BoxGeometry(0.22, 0.76, 0.24);
    legGeo.translate(0, -0.38, 0);

    this.leftLeg = new THREE.Mesh(legGeo, shortsMat);
    this.leftLeg.position.set(-0.18, 0.86, 0);
    this.leftLeg.castShadow = true;
    const leftShoe = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.34), shoeMat);
    leftShoe.position.set(0, -0.76, -0.05);
    this.leftLeg.add(leftShoe);
    this.bodyGroup.add(this.leftLeg);

    this.rightLeg = new THREE.Mesh(legGeo, shortsMat);
    this.rightLeg.position.set(0.18, 0.86, 0);
    this.rightLeg.castShadow = true;
    const rightShoe = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.34), shoeMat);
    rightShoe.position.set(0, -0.76, -0.05);
    this.rightLeg.add(rightShoe);
    this.bodyGroup.add(this.rightLeg);

    const armGeo = new THREE.BoxGeometry(0.18, 0.64, 0.18);
    armGeo.translate(0, -0.32, 0);

    this.leftArm = new THREE.Mesh(armGeo, skinMat);
    this.leftArm.position.set(-0.46, 1.56, 0);
    this.leftArm.castShadow = true;
    this.bodyGroup.add(this.leftArm);

    this.rightArm = new THREE.Mesh(armGeo, skinMat);
    this.rightArm.position.set(0.46, 1.56, 0);
    this.rightArm.castShadow = true;
    this.bodyGroup.add(this.rightArm);

    this.runnerPivot.add(this.bodyGroup);
  }

  public reset(): void {
    this.currentLane = 1;
    this.targetX = LANE_POSITIONS[1];
    this.group.position.set(this.targetX, 0, 0);
    this.group.rotation.set(0, 0, 0);
    this.runnerPivot.position.set(0, 0, 0);
    this.runnerPivot.rotation.set(0, 0, 0);
    this.runnerPivot.visible = true;
    this.posY = 0;
    this.velY = 0;
    this.isJumping = false;
    this.isSliding = false;
    this.isSurfing = false;
    this.isTurbo = false;
    this.isFirstPerson = false;
    this.pendingSlide = false;
    this.slideTimer = 0;
    this.surfDeployProgress = 0;
    this.kickflipTimer = 0;
    this.bodyGroup.scale.set(1, 1, 1);
    this.bodyGroup.rotation.set(0, 0, 0);
    this.shieldMesh.visible = false;
    this.surfboardGroup.visible = false;
    this.surfboardGroup.position.set(0, 0, 0);
    this.boardDeckPivot.rotation.set(0, 0, 0);
    this.boardDeckPivot.position.set(0, 0, 0);
    this.playAnimation('run', true);
  }

  public moveLane(delta: -1 | 1): void {
    const next = Math.max(0, Math.min(2, this.currentLane + delta));
    if (next !== this.currentLane) {
      this.currentLane = next;
      this.targetX = LANE_POSITIONS[this.currentLane];
    }
  }

  public jump(): boolean {
    if (this.isJumping) return false;
    this.isJumping = true;
    this.isSliding = false;
    this.pendingSlide = false;
    this.slideTimer = 0;
    this.velY = this.JUMP_VEL;

    if (this.isSurfing) {
      this.kickflipTimer = this.KICKFLIP_DURATION;
      this.trickDirection = -this.trickDirection;
    }

    this.playAnimation('jump', true);
    return true;
  }

  public slide(): boolean {
    if (this.isJumping) {
      this.velY = -32;
      this.pendingSlide = true;
      this.kickflipTimer = 0;
      this.playAnimation('slide', true);
      return true;
    }
    this.isSliding = true;
    this.pendingSlide = false;
    this.slideTimer = this.SLIDE_DURATION;
    this.playAnimation('slide', true);
    return true;
  }

  public setTurboVisual(active: boolean): void {
    this.isTurbo = active;
    this.shieldMesh.visible = active && !this.isFirstPerson;
  }

  /** Hides character body in FPP so the lens sees cleanly over the glowing hoverboard nose */
  public setFirstPersonVisual(active: boolean): void {
    if (this.isFirstPerson === active) return;
    this.isFirstPerson = active;
    this.runnerPivot.visible = !active;
    this.shieldMesh.visible = this.isTurbo && !active;
  }

  public setSurfing(active: boolean): void {
    if (this.isSurfing === active) return;
    this.isSurfing = active;
    this.surfboardGroup.visible = active;

    if (active) {
      this.surfDeployProgress = 0.01;
      this.kickflipTimer = 0;
      if (!this.isJumping && !this.isSliding) {
        this.playSurfOrRun();
      }
    } else {
      this.surfDeployProgress = 0;
      this.kickflipTimer = 0;
      this.setFirstPersonVisual(false);
      this.surfboardGroup.position.set(0, 0, 0);
      this.boardDeckPivot.rotation.set(0, 0, 0);
      this.boardDeckPivot.position.set(0, 0, 0);
      if (!this.isJumping && !this.isSliding) {
        this.playAnimation('run', true);
      }
    }
  }

  public getY(): number {
    return this.posY;
  }

  private updateHoverboardTransform(dt: number, laneDx: number): void {
    if (!this.isSurfing) return;

    this.surfDeployProgress = Math.min(1, this.surfDeployProgress + dt * 5.5);
    const popEase = 1 - Math.pow(1 - this.surfDeployProgress, 3);
    this.surfboardGroup.scale.set(popEase, popEase, popEase);

    // Push the hoverboard slightly forward in FPP so its neon nose & aero wings frame the bottom of the screen
    const targetBoardZ = this.isFirstPerson ? -0.68 : 0;
    this.surfboardGroup.position.z = THREE.MathUtils.lerp(
      this.surfboardGroup.position.z,
      targetBoardZ,
      Math.min(1, dt * 10)
    );

    const inTrick = this.kickflipTimer > 0 && this.isJumping;
    if (this.kickflipTimer > 0) {
      this.kickflipTimer = Math.max(0, this.kickflipTimer - dt);
    }

    let targetPitch = Math.sin(this.elapsed * 7) * 0.045;
    let targetRoll = THREE.MathUtils.clamp(-laneDx * 0.16, -0.45, 0.45);
    let targetYaw = THREE.MathUtils.clamp(-laneDx * 0.09, -0.28, 0.28);
    let targetBoardY = 0;

    if (inTrick) {
      const progress = 1 - this.kickflipTimer / this.KICKFLIP_DURATION;
      this.boardDeckPivot.rotation.z = progress * Math.PI * 2 * this.trickDirection;
      this.boardDeckPivot.rotation.x = Math.sin(progress * Math.PI) * 0.48;
      this.boardDeckPivot.rotation.y = Math.sin(progress * Math.PI) * 0.25 * this.trickDirection;
      this.boardDeckPivot.position.y = -Math.sin(progress * Math.PI) * 0.18;
    } else {
      if (this.isSliding) {
        targetPitch = -0.14;
        targetBoardY = -0.07;
      } else if (this.isJumping) {
        targetPitch = 0.22;
      }

      const lerpRate = Math.min(1, dt * 16);
      this.boardDeckPivot.rotation.x = THREE.MathUtils.lerp(
        this.boardDeckPivot.rotation.x,
        targetPitch,
        lerpRate
      );
      this.boardDeckPivot.rotation.z = THREE.MathUtils.lerp(
        this.boardDeckPivot.rotation.z,
        targetRoll,
        lerpRate
      );
      this.boardDeckPivot.rotation.y = THREE.MathUtils.lerp(
        this.boardDeckPivot.rotation.y,
        targetYaw,
        lerpRate
      );
      this.boardDeckPivot.position.y = THREE.MathUtils.lerp(
        this.boardDeckPivot.position.y,
        targetBoardY,
        lerpRate
      );
    }

    const wingOut = this.isSliding ? 0.68 : this.isTurbo ? 0.62 : 0.48;
    const wingTilt = this.isSliding ? -0.22 : this.isJumping ? 0.28 : 0.04;
    this.leftWing.position.x = THREE.MathUtils.lerp(this.leftWing.position.x, -wingOut, dt * 14);
    this.rightWing.position.x = THREE.MathUtils.lerp(this.rightWing.position.x, wingOut, dt * 14);
    this.leftWing.rotation.z = THREE.MathUtils.lerp(this.leftWing.rotation.z, -wingTilt, dt * 14);
    this.rightWing.rotation.z = THREE.MathUtils.lerp(this.rightWing.rotation.z, wingTilt, dt * 14);

    const deckTarget = this.isSliding
      ? COLOR_GRIND_DECK
      : inTrick
      ? COLOR_TRICK_DECK
      : this.isTurbo
      ? COLOR_TURBO_DECK
      : COLOR_CRUISE_DECK;
    const glowTarget = this.isSliding
      ? COLOR_GRIND_GLOW
      : inTrick
      ? COLOR_TRICK_GLOW
      : this.isTurbo
      ? COLOR_TURBO_GLOW
      : COLOR_CRUISE_GLOW;
    const stripeTarget = this.isSliding
      ? COLOR_GRIND_STRIPE
      : inTrick
      ? COLOR_TRICK_STRIPE
      : COLOR_CRUISE_STRIPE;

    const colorAlpha = Math.min(1, dt * 12);
    this.boardDeckMat.color.lerp(deckTarget, colorAlpha);
    this.boardDeckMat.emissive.lerp(deckTarget, colorAlpha);
    this.boardStripeMat.color.lerp(stripeTarget, colorAlpha);
    this.boardUnderglowMat.color.lerp(glowTarget, colorAlpha);
    this.thrusterFlameMat.color.lerp(glowTarget, colorAlpha);

    const baseFlameLen = this.isTurbo ? 1.85 : this.isSliding ? 1.55 : inTrick ? 1.65 : 1.05;
    for (let i = 0; i < this.thrusterFlames.length; i++) {
      const f = this.thrusterFlames[i];
      const flicker = 0.85 + Math.sin(this.elapsed * 32 + i * 2.1) * 0.22;
      f.scale.set(1, 1, baseFlameLen * flicker);
    }

    for (let i = 0; i < this.surfWakes.length; i++) {
      const w = this.surfWakes[i];
      w.visible = !this.isJumping;
      const wakeLen = this.isSliding ? 1.35 : 1.0;
      w.scale.y = (0.85 + Math.sin(this.elapsed * 18 + i * 1.4) * 0.25) * wakeLen;
    }
  }

  public update(dt: number, speed: number, groundY = 0): void {
    this.elapsed += dt;

    const dx = this.targetX - this.group.position.x;
    this.group.position.x += dx * Math.min(1, dt * 15);

    const bankMult = this.isSurfing ? 0.13 : 0.08;
    this.group.rotation.z = THREE.MathUtils.lerp(
      this.group.rotation.z,
      -dx * bankMult,
      Math.min(1, dt * 14)
    );

    if (this.isJumping) {
      this.velY += this.GRAVITY * dt;
      this.posY += this.velY * dt;

      if (this.velY > 0 && this.posY < groundY) {
        this.posY = groundY;
      }

      if (this.velY <= 0 && this.posY <= groundY) {
        this.posY = groundY;
        this.velY = 0;
        this.isJumping = false;
        this.kickflipTimer = 0;

        if (this.pendingSlide) {
          this.pendingSlide = false;
          this.isSliding = true;
          this.slideTimer = this.SLIDE_DURATION;
          this.playAnimation('slide', false);
        } else {
          this.playSurfOrRun();
        }
      }
    } else {
      if (groundY < this.posY - 0.2) {
        this.isJumping = true;
        this.velY = 0;
        this.isSliding = false;
        this.playAnimation('jump', false);
      } else {
        this.posY = groundY;
      }
    }

    const surfBob = this.isSurfing && !this.isJumping ? 0.16 + Math.sin(this.elapsed * 8.5) * 0.055 : 0;
    this.group.position.y = this.posY + surfBob;

    const targetPivotY = this.isSurfing ? (this.isSliding ? 0.16 : 0.25) : 0;
    const targetPivotYaw = this.isSurfing && !this.isSliding && !this.isJumping ? 0.58 : 0;
    const targetPivotPitch = this.isSurfing
      ? this.isSliding
        ? 0.22
        : this.isJumping
        ? -0.08
        : 0.1 + Math.sin(this.elapsed * 4.5) * 0.04
      : 0;
    const targetPivotRoll = this.isSurfing
      ? THREE.MathUtils.clamp(-dx * 0.08, -0.25, 0.25) + Math.sin(this.elapsed * 3.5) * 0.04
      : 0;

    const pivotLerp = Math.min(1, dt * 13);
    this.runnerPivot.position.y = THREE.MathUtils.lerp(this.runnerPivot.position.y, targetPivotY, pivotLerp);
    this.runnerPivot.rotation.y = THREE.MathUtils.lerp(this.runnerPivot.rotation.y, targetPivotYaw, pivotLerp);
    this.runnerPivot.rotation.x = THREE.MathUtils.lerp(this.runnerPivot.rotation.x, targetPivotPitch, pivotLerp);
    this.runnerPivot.rotation.z = THREE.MathUtils.lerp(this.runnerPivot.rotation.z, targetPivotRoll, pivotLerp);

    this.updateHoverboardTransform(dt, dx);

    if (this.isSliding) {
      this.slideTimer -= dt;
      if (this.slideTimer <= 0) {
        this.isSliding = false;
        this.playSurfOrRun();
      }
    }

    if (this.shieldMesh.visible) {
      this.shieldMesh.rotation.y += dt * 2.2;
    }

    if (this.hasCustomModel && this.mixer) {
      if (this.activeActionName === 'run' && this.actions.run) {
        if (this.isSurfing && !this.actions.surf) {
          this.actions.run.setEffectiveTimeScale(0);
        } else {
          this.actions.run.setEffectiveTimeScale(speed / 20);
        }
      }
      this.mixer.update(dt);
      return;
    }

    this.runPhase += dt * (speed * 0.65);
    if (this.isSurfing && !this.isJumping && !this.isSliding) {
      this.leftLeg.rotation.x = 0.32;
      this.rightLeg.rotation.x = -0.32;
      this.leftArm.rotation.z = -0.65 + Math.sin(this.elapsed * 5) * 0.08;
      this.rightArm.rotation.z = 0.65 - Math.sin(this.elapsed * 5) * 0.08;
      this.leftArm.rotation.x = 0.1;
      this.rightArm.rotation.x = -0.1;
    } else {
      const swing = this.isJumping ? 0.45 : Math.sin(this.runPhase) * 0.85;
      this.leftLeg.rotation.x = swing;
      this.rightLeg.rotation.x = -swing;
      this.leftArm.rotation.x = -swing * 0.8;
      this.rightArm.rotation.x = swing * 0.8;
      this.leftArm.rotation.z = 0;
      this.rightArm.rotation.z = 0;
    }

    const targetScaleY = this.isSliding ? 0.52 : this.isSurfing ? 0.94 : 1.0;
    const targetTiltX = this.isSliding ? -0.55 : 0.12;
    this.bodyGroup.scale.y = THREE.MathUtils.lerp(this.bodyGroup.scale.y, targetScaleY, dt * 16);
    this.bodyGroup.rotation.x = THREE.MathUtils.lerp(this.bodyGroup.rotation.x, targetTiltX, dt * 16);
  }

  public getHitbox(): PlayerHitbox {
    return {
      x: this.group.position.x,
      y: this.posY,
      width: 0.72,
      height: this.isSliding ? 0.85 : 1.85,
      isJumping: this.isJumping,
      isSliding: this.isSliding,
    };
  }
}