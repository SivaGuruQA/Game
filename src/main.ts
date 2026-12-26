import * as THREE from 'three';
import './style.css';
import { CHENNAI_ROUTES, RouteDefinition } from './routes';
import { PlayerController } from './player';
import { ChennaiTerrain } from './terrain';
import { ObstacleManager } from './obstacles';
import { MonsoonSystem } from './monsoon';
import { MetroCrashSystem } from './metroCrash';
import { MultiplayerManager } from './multiplayer';
import { BuildingManager } from './BuildingManager';

type GameState = 'menu' | 'playing' | 'paused' | 'gameover';

const BEST_SCORE_KEY = 'chennai_runner_best_score_v1';
const METRO_LINE_ROUTES = new Set<string>(['cyber-chennai', 'anna-salai']);

// DOM Elements
const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const hud = document.getElementById('hud')!;
const startOverlay = document.getElementById('start-overlay')!;
const pauseOverlay = document.getElementById('pause-overlay')!;
const gameoverOverlay = document.getElementById('gameover-overlay')!;
const routeGrid = document.getElementById('route-grid')!;
const routeBadge = document.getElementById('route-badge')!;
const scoreVal = document.getElementById('score-val')!;
const bestVal = document.getElementById('best-val')!;
const finalScoreEl = document.getElementById('final-score')!;
const finalDistEl = document.getElementById('final-dist')!;
const finalBestEl = document.getElementById('final-best')!;
const gameoverReasonEl = document.getElementById('gameover-reason')!;
const turboFill = document.getElementById('turbo-fill')!;
const turboBtn = document.getElementById('turbo-btn') as HTMLButtonElement;
const retryBtn = document.getElementById('retry-btn') as HTMLButtonElement;
const mapModeBtn = document.getElementById('map-mode-btn')!;
const toastEl = document.getElementById('toast')!;

// Auto-inject Weather Badge, Surfboard Badge, FPP Toggle & Flood Surge Bar into HUD
const hudControls = hud.querySelector('.hud-controls')!;
const weatherBadge = document.createElement('span');
weatherBadge.className = 'chip-badge';
weatherBadge.textContent = '🌃 Cyber Night';
hudControls.appendChild(weatherBadge);

const surfBadge = document.createElement('span');
surfBadge.className = 'chip-badge';
surfBadge.style.cssText =
  'display:none;border-color:#22d3ee;color:#67e8f9;background:rgba(8,51,68,0.88);';
hudControls.appendChild(surfBadge);

const surfCamBtn = document.createElement('button');
surfCamBtn.className = 'chip-btn';
surfCamBtn.style.cssText =
  'display:none;border-color:#ec4899;color:#fbcfe8;background:rgba(80,7,36,0.85);';
surfCamBtn.textContent = '🎥 FPP';
hudControls.appendChild(surfCamBtn);

const turboWrap = hud.querySelector('.turbo-wrap')!;
const floodMeterWrap = document.createElement('div');
floodMeterWrap.style.cssText = 'display:none;flex-direction:column;gap:3px;margin-bottom:4px;';
const floodLabelRow = document.createElement('div');
floodLabelRow.style.cssText =
  'display:flex;justify-content:space-between;font-size:11px;font-weight:800;letter-spacing:0.05em;color:#7dd3fc;';
floodLabelRow.innerHTML = '<span>🌊 FLOOD SURGE</span><span id="flood-pct">0%</span>';
const floodBarBg = document.createElement('div');
floodBarBg.className = 'turbo-bar-bg';
const floodBarFill = document.createElement('div');
floodBarFill.style.cssText =
  'width:0%;height:100%;background:linear-gradient(90deg,#38bdf8,#0284c7,#ef4444);transition:width 0.12s ease;';
floodBarBg.appendChild(floodBarFill);
floodMeterWrap.appendChild(floodLabelRow);
floodMeterWrap.appendChild(floodBarBg);
turboWrap.prepend(floodMeterWrap);
const floodPctEl = floodLabelRow.querySelector('#flood-pct') as HTMLSpanElement;

// Three.js Setup
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070417);
scene.fog = new THREE.Fog(0x1b0b38, 48, 175);

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 300);
camera.position.set(0, 5.2, 8.8);
camera.lookAt(0, 1.5, -14);

const hemiLight = new THREE.HemisphereLight(0xfef9c3, 0x334155, 0.95);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xffffff, 1.25);
sunLight.position.set(18, 32, 14);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(1024, 1024);
scene.add(sunLight);

// Game Modules
let selectedRoute: RouteDefinition = CHENNAI_ROUTES[0];
const player = new PlayerController(scene);
const terrain = new ChennaiTerrain(scene, selectedRoute);
const obstacles = new ObstacleManager(scene);
const monsoon = new MonsoonSystem(scene, hemiLight, sunLight);
const metroCrash = new MetroCrashSystem(scene);
const buildings = new BuildingManager(scene, selectedRoute.id);
buildings.init().catch(console.error);

monsoon.setCyberMode(selectedRoute.id === 'cyber-chennai');
metroCrash.setEnabled(METRO_LINE_ROUTES.has(selectedRoute.id));

// Game State
let state: GameState = 'menu';
let score = 0;
let bestScore = Number(localStorage.getItem(BEST_SCORE_KEY) || '0');
let distance = 0;
let speed = 22;
let turboCharge = 0;
let turboTimer = 0;
let surfTimer = 0;
let surfFppEnabled = true;
let fppBlend = 0;
let fppEyeHeight = 1.82;
let splashSlowTimer = 0;
let shakeTimer = 0;
let floodDanger = 0;
let toastTimeout: number | undefined;

bestVal.textContent = String(bestScore);

function showToast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => toastEl.classList.remove('show'), 1600);
}

function toggleSurfCamera(): void {
  surfFppEnabled = !surfFppEnabled;
  surfCamBtn.textContent = surfFppEnabled ? '🎥 FPP' : '🎥 TPP';
  showToast(surfFppEnabled ? '🎥 FIRST-PERSON SURF CAM ON' : '🎥 THIRD-PERSON SURF CAM ON');
}
surfCamBtn.onclick = toggleSurfCamera;

function selectRouteById(routeId: string): void {
  const found = CHENNAI_ROUTES.find((r) => r.id === routeId);
  if (!found) return;
  selectedRoute = found;
  terrain.setRoute(found);
  const isCyber = found.id === 'cyber-chennai';
  monsoon.setCyberMode(isCyber);
  buildings.setRoute(found.id);
  metroCrash.setEnabled(METRO_LINE_ROUTES.has(found.id));
  routeBadge.textContent = found.name;
  renderRoutes();
}

const multiplayer = new MultiplayerManager(scene, {
  onRaceStart: (routeId, seed) => {
    selectRouteById(routeId);
    startRun(seed);
    showToast('🏁 RACE STARTED! GO!');
  },
  onRouteChangedByHost: (routeId) => {
    selectRouteById(routeId);
  },
  getSelectedRouteId: () => selectedRoute.id,
  showToast,
});

// Route Selector UI
function renderRoutes(): void {
  routeGrid.innerHTML = '';
  for (const r of CHENNAI_ROUTES) {
    const btn = document.createElement('button');
    btn.className = `route-option ${r.id === selectedRoute.id ? 'active' : ''}`;
    if (r.id === 'cyber-chennai') {
      btn.style.gridColumn = '1 / -1';
      btn.style.borderColor = r.id === selectedRoute.id ? '#22d3ee' : 'rgba(34,211,238,0.4)';
      btn.style.background =
        r.id === selectedRoute.id
          ? 'linear-gradient(135deg, rgba(8,145,178,0.45), rgba(168,85,247,0.35))'
          : 'rgba(15,23,42,0.9)';
    }
    btn.innerHTML = `<span>${r.name}</span><small>${r.subtitle}</small>`;
    btn.onclick = () => {
      if (multiplayer.isInRoom() && !multiplayer.isHost()) {
        showToast('Only the Room Host can change the route!');
        return;
      }
      selectRouteById(r.id);
      multiplayer.notifyHostRouteChanged(r.id);
    };
    routeGrid.appendChild(btn);
  }
}
renderRoutes();

function resetCameraToTpp(): void {
  fppBlend = 0;
  fppEyeHeight = 1.82;
  player.setFirstPersonVisual(false);
  camera.fov = 62;
  camera.updateProjectionMatrix();
  camera.position.set(0, 5.2, 8.8);
  camera.lookAt(0, 1.5, -14);
}

function startRun(seed?: number): void {
  state = 'playing';
  score = 0;
  distance = 0;
  speed = 22;
  turboCharge = 0;
  turboTimer = 0;
  surfTimer = 0;
  splashSlowTimer = 0;
  shakeTimer = 0;
  floodDanger = 0;

  player.reset();
  resetCameraToTpp();
  obstacles.reset(seed);
  terrain.setRoute(selectedRoute);
  monsoon.reset();
  const isCyber = selectedRoute.id === 'cyber-chennai';
  monsoon.setCyberMode(isCyber);
  buildings.setRoute(selectedRoute.id);
  metroCrash.reset();
  metroCrash.setEnabled(METRO_LINE_ROUTES.has(selectedRoute.id));

  routeBadge.textContent = selectedRoute.name;
  weatherBadge.textContent = isCyber ? '🌃 Cyber Night' : '☀️ Clear';
  surfBadge.style.display = 'none';
  surfCamBtn.style.display = 'none';
  startOverlay.classList.add('hidden');
  pauseOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  hud.classList.remove('hidden');
  updateHud();
}

function setPaused(paused: boolean): void {
  if (state !== 'playing' && state !== 'paused') return;
  state = paused ? 'paused' : 'playing';
  pauseOverlay.classList.toggle('hidden', !paused);
}

function triggerGameOver(reason: string): void {
  state = 'gameover';
  surfTimer = 0;
  player.setSurfing(false);
  resetCameraToTpp();

  const finalInt = Math.floor(score);
  if (finalInt > bestScore) {
    bestScore = finalInt;
    localStorage.setItem(BEST_SCORE_KEY, String(bestScore));
  }
  gameoverReasonEl.textContent = reason;
  finalScoreEl.textContent = String(finalInt);
  finalDistEl.textContent = `${Math.floor(distance)} m`;
  finalBestEl.textContent = String(bestScore);
  bestVal.textContent = String(bestScore);
  hud.classList.add('hidden');
  gameoverOverlay.classList.remove('hidden');

  const hb = player.getHitbox();
  multiplayer.pushFinalCrashState({
    x: hb.x,
    y: hb.y,
    distance,
    speed: 0,
    score: finalInt,
    alive: false,
    jumping: false,
    sliding: hb.isSliding,
    turbo: false,
  });

  if (multiplayer.isInRoom()) {
    retryBtn.textContent = multiplayer.isHost() ? '🏁 REMATCH WITH ROOM' : 'WAITING FOR HOST...';
    retryBtn.disabled = !multiplayer.isHost();
  } else {
    retryBtn.textContent = 'RUN AGAIN';
    retryBtn.disabled = false;
  }
}

function activateTurbo(): void {
  if (state !== 'playing' || turboCharge < 100 || turboTimer > 0) return;
  turboCharge = 0;
  turboTimer = 5.0;
  splashSlowTimer = 0;
  shakeTimer = 0.25;
  player.setTurboVisual(true);
  showToast('☕ FILTER COFFEE TURBO!');
}

function updateHud(): void {
  scoreVal.textContent = String(Math.floor(score));
  bestVal.textContent = String(Math.max(bestScore, Math.floor(score)));
  const fillPct = turboTimer > 0 ? (turboTimer / 5.0) * 100 : turboCharge;
  turboFill.style.width = `${Math.min(100, fillPct)}%`;
  turboBtn.disabled = turboCharge < 100 && turboTimer <= 0;
  turboBtn.textContent = turboTimer > 0 ? '⚡ TURBO ACTIVE!' : '☕ COFFEE TURBO';

  if (surfTimer > 0) {
    surfBadge.style.display = 'inline-block';
    surfBadge.textContent = `🏄 SURF ${Math.ceil(surfTimer)}s`;
    surfCamBtn.style.display = 'inline-block';
    surfCamBtn.textContent = surfFppEnabled ? '🎥 FPP' : '🎥 TPP';
  } else {
    surfBadge.style.display = 'none';
    surfCamBtn.style.display = 'none';
  }

  if (floodDanger > 2) {
    floodMeterWrap.style.display = 'flex';
    const pct = Math.round(floodDanger);
    floodBarFill.style.width = `${pct}%`;
    floodPctEl.textContent = `${pct}%`;
    floodLabelRow.style.color = pct > 70 ? '#f87171' : '#7dd3fc';
  } else {
    floodMeterWrap.style.display = 'none';
  }
}

// UI Buttons
document.getElementById('start-btn')!.onclick = () => startRun();
retryBtn.onclick = () => {
  if (multiplayer.isInRoom()) {
    if (multiplayer.isHost()) multiplayer.hostStartRace();
  } else {
    startRun();
  }
};
document.getElementById('pause-btn')!.onclick = () => setPaused(true);
document.getElementById('resume-btn')!.onclick = () => setPaused(false);
document.getElementById('restart-pause-btn')!.onclick = () => {
  if (multiplayer.isInRoom() && multiplayer.isHost()) multiplayer.hostStartRace();
  else if (!multiplayer.isInRoom()) startRun();
  else showToast('Only the Room Host can restart the race!');
};
document.getElementById('menu-pause-btn')!.onclick = () => {
  state = 'menu';
  metroCrash.reset();
  resetCameraToTpp();
  pauseOverlay.classList.add('hidden');
  hud.classList.add('hidden');
  startOverlay.classList.remove('hidden');
};
document.getElementById('menu-over-btn')!.onclick = () => {
  state = 'menu';
  metroCrash.reset();
  resetCameraToTpp();
  gameoverOverlay.classList.add('hidden');
  startOverlay.classList.remove('hidden');
};
turboBtn.onclick = activateTurbo;

mapModeBtn.onclick = () => {
  const mode = terrain.cycleMapStyle();
  monsoon.setBaseTheme(mode);
  buildings.setNightMode(mode === 'night');
  if (mode === 'street') {
    mapModeBtn.textContent = '🗺️ Street';
  } else if (mode === 'satellite') {
    mapModeBtn.textContent = '🛰️ Satellite';
  } else {
    mapModeBtn.textContent = '🌙 Night';
  }
};

// Keyboard Controls (M = Asteroid Metro Crash, F = Flood + Surfboard, V = Toggle Surf FPP/TPP)
window.addEventListener('keydown', (e) => {
  if (document.activeElement?.tagName === 'INPUT') return;

  if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
    setPaused(state === 'playing');
    return;
  }
  if (state !== 'playing') return;

  if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') player.moveLane(-1);
  else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') player.moveLane(1);
  else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W' || e.key === ' ') player.jump();
  else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') player.slide();
  else if (e.key === 'Shift') activateTurbo();
  else if (e.key === 'v' || e.key === 'V') {
    if (surfTimer > 0) toggleSurfCamera();
  } else if (e.key === 'm' || e.key === 'M') {
    const msg = metroCrash.triggerNow(speed, true);
    if (msg) showToast(msg);
  } else if (e.key === 'f' || e.key === 'F') {
    if (monsoon.triggerStormNow()) {
      obstacles.spawnFloodSurfboard();
      showToast('⛈️ FLOOD SURGE! GRAB THE 🏄 SURFBOARD AHEAD!');
    }
  }
});

// Touch Swipe & Double-Tap Controls
let touchStartX = 0;
let touchStartY = 0;
let lastTapTime = 0;

window.addEventListener(
  'touchstart',
  (e) => {
    if (state !== 'playing' || e.touches.length === 0) return;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;

    const now = performance.now();
    if (now - lastTapTime < 280) {
      activateTurbo();
    }
    lastTapTime = now;
  },
  { passive: true }
);

window.addEventListener(
  'touchend',
  (e) => {
    if (state !== 'playing' || e.changedTouches.length === 0) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    const threshold = 28;

    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > threshold) {
      player.moveLane(dx > 0 ? 1 : -1);
    } else if (Math.abs(dy) > threshold) {
      if (dy < 0) player.jump();
      else player.slide();
    }
  },
  { passive: true }
);

// Resize Handler
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Main Loop
const clock = new THREE.Clock();
let lastFloodActive = false;

function animate(): void {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

  if (state === 'playing') {
    if (splashSlowTimer > 0) splashSlowTimer = Math.max(0, splashSlowTimer - dt);
    if (shakeTimer > 0) shakeTimer = Math.max(0, shakeTimer - dt);

    if (surfTimer > 0) {
      surfTimer -= dt;
      if (surfTimer <= 0) {
        surfTimer = 0;
        player.setSurfing(false);
        showToast('🏄 Surfboard power faded!');
      }
    }

    const isSurfing = surfTimer > 0;
    const speedMult =
      turboTimer > 0 ? 1.45 : isSurfing ? 1.12 : splashSlowTimer > 0 ? 0.72 : 1.0;
    const activeSpeed = speed * speedMult;

    speed = Math.min(44, speed + dt * 0.45);
    distance += activeSpeed * dt;
    score += activeSpeed * dt * (turboTimer > 0 ? 2 : 1);

    if (turboTimer > 0) {
      turboTimer -= dt;
      if (turboTimer <= 0) {
        turboTimer = 0;
        player.setTurboVisual(false);
      }
    }

    const res = obstacles.update(
      dt,
      activeSpeed,
      player.getHitbox(),
      turboTimer > 0,
      lastFloodActive,
      isSurfing
    );
    player.update(dt, activeSpeed, res.groundY);
    terrain.update(dt, activeSpeed, distance);
    buildings.updateScrollingWorld(activeSpeed, dt);

    if (res.surfboardCollected) {
      surfTimer = 12.0;
      splashSlowTimer = 0;
      player.setSurfing(true);
      monsoon.pushFloodBack(20);
      score += 100;
      showToast(
        surfFppEnabled
          ? '🏄 FPP HOVER-SURF MODE! (Press V for TPP)'
          : '🏄 HOVER-SURFBOARD EQUIPPED! RIDE THE FLOOD!'
      );
    }

    const crashRes = metroCrash.update(dt, activeSpeed, player.getHitbox(), turboTimer > 0);
    if (crashRes.clearZoneZ !== null) {
      obstacles.clearZone(crashRes.clearZoneZ, 16);
    }
    if (crashRes.cameraShake > 0) {
      shakeTimer = Math.max(shakeTimer, crashRes.cameraShake);
    }
    if (crashRes.eventText) {
      showToast(crashRes.eventText);
    }
    if (crashRes.bonusPoints > 0) {
      score += crashRes.bonusPoints;
      if (crashRes.bonusText) showToast(crashRes.bonusText);
    }

    if (res.puddleSplashed) {
      if (surfTimer > 0) {
        score += 60;
        monsoon.pushFloodBack(12);
        showToast('🏄 WAVE BOOST +60!');
      } else {
        splashSlowTimer = 1.1;
        shakeTimer = Math.max(shakeTimer, 0.35);
        monsoon.triggerPuddleSurge();
        showToast('💦 PUDDLE SPLASH! GRAB A 🏄 SURFBOARD!');
      }
    }

    const monsoonRes = monsoon.update(
      dt,
      activeSpeed,
      player.getY(),
      turboTimer > 0,
      surfTimer > 0
    );
    floodDanger = monsoonRes.floodDanger;
    lastFloodActive = monsoonRes.floodActive;
    weatherBadge.textContent = monsoonRes.weatherLabel;
    score += monsoonRes.highGroundPoints;

    if (monsoonRes.stormJustStarted) {
      obstacles.spawnFloodSurfboard();
    }
    if (monsoonRes.eventText) {
      showToast(monsoonRes.eventText);
    }
    if (res.coinsCollected > 0) {
      score += res.coinsCollected * 25;
      turboCharge = Math.min(100, turboCharge + res.coinsCollected * 10);
    }
    if (res.coffeeCollected) {
      turboCharge = 100;
      showToast('☕ COFFEE READY! TAP TURBO!');
    }
    if (res.bonusPoints > 0) {
      score += res.bonusPoints;
      if (res.bonusText) showToast(res.bonusText);
    }

    const hb = player.getHitbox();
    multiplayer.update(
      dt,
      {
        x: hb.x,
        y: hb.y,
        distance,
        speed: activeSpeed,
        score: Math.floor(score),
        alive: true,
        jumping: hb.isJumping,
        sliding: hb.isSliding,
        turbo: turboTimer > 0,
      },
      true
    );

    if (crashRes.hitLabel) {
      triggerGameOver(crashRes.hitLabel);
    } else if (res.hitLabel) {
      triggerGameOver(`Hit: ${res.hitLabel}`);
    } else if (monsoonRes.sweptAway) {
      triggerGameOver('🌊 Swept away by Flood! Grab a 🏄 Surfboard or climb Bus Roofs!');
    }

    // Smooth TPP <-> FPP Hover-Surf Camera Transition
    const wantFpp = isSurfing && surfFppEnabled;
    fppBlend = THREE.MathUtils.lerp(fppBlend, wantFpp ? 1 : 0, Math.min(1, dt * 7.5));
    player.setFirstPersonVisual(fppBlend > 0.55);

    const targetFov = THREE.MathUtils.lerp(62, turboTimer > 0 ? 82 : 76, fppBlend);
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, dt * 8));
      camera.updateProjectionMatrix();
    }

    const playerX = player.group.position.x;
    const playerY = player.getY();
    const shakeStrength = Math.min(1, shakeTimer * 2.2);
    const shakeX = shakeTimer > 0 ? (Math.random() - 0.5) * 0.7 * shakeStrength : 0;
    const shakeY = shakeTimer > 0 ? (Math.random() - 0.5) * 0.45 * shakeStrength : 0;

    // Third-person camera coordinates
    const tppCamX = playerX * 0.55;
    const tppCamY = 5.2 + playerY * 0.72;
    const tppCamZ = 8.8;
    const tppLookX = playerX * 0.3;
    const tppLookY = 1.5 + playerY * 0.62;
    const tppLookZ = -14;

    // First-person surf camera coordinates
    const targetEye = hb.isSliding ? 1.08 : 1.82;
    fppEyeHeight = THREE.MathUtils.lerp(fppEyeHeight, targetEye, Math.min(1, dt * 14));
    const fppCamX = playerX;
    const fppCamY = player.group.position.y + fppEyeHeight;
    const fppCamZ = 0.28;
    const fppLookX = playerX;
    const fppLookY = player.group.position.y + (hb.isSliding ? 0.85 : 1.15);
    const fppLookZ = -18;

    const desiredX = THREE.MathUtils.lerp(tppCamX, fppCamX, fppBlend);
    const desiredY = THREE.MathUtils.lerp(tppCamY, fppCamY, fppBlend);
    const desiredZ = THREE.MathUtils.lerp(tppCamZ, fppCamZ, fppBlend);

    const posFollow = Math.min(1, dt * THREE.MathUtils.lerp(6, 22, fppBlend));
    camera.position.x = THREE.MathUtils.lerp(camera.position.x, desiredX, posFollow) + shakeX;
    camera.position.y = THREE.MathUtils.lerp(camera.position.y, desiredY, posFollow) + shakeY;
    camera.position.z = THREE.MathUtils.lerp(camera.position.z, desiredZ, posFollow);

    camera.lookAt(
      THREE.MathUtils.lerp(tppLookX, fppLookX, fppBlend),
      THREE.MathUtils.lerp(tppLookY, fppLookY, fppBlend),
      THREE.MathUtils.lerp(tppLookZ, fppLookZ, fppBlend)
    );

    if (fppBlend > 0.05) {
      const fppRoll = THREE.MathUtils.clamp(player.group.rotation.z * 0.25, -0.09, 0.09) * fppBlend;
      camera.rotateZ(fppRoll);
    }

    updateHud();
  } else {
    terrain.update(dt, 6, distance);
    buildings.updateScrollingWorld(6, dt);
    monsoon.updateIdle(dt);
    distance += 6 * dt;
    camera.position.y = THREE.MathUtils.lerp(camera.position.y, 5.2, dt * 4);
    camera.position.z = THREE.MathUtils.lerp(camera.position.z, 8.8, dt * 4);

    if (state === 'gameover' && multiplayer.isInRoom()) {
      const hb = player.getHitbox();
      multiplayer.update(
        dt,
        {
          x: hb.x,
          y: hb.y,
          distance,
          speed: 0,
          score: Math.floor(score),
          alive: false,
          jumping: false,
          sliding: false,
          turbo: false,
        },
        false
      );
    }
  }

  renderer.render(scene, camera);
}

animate();