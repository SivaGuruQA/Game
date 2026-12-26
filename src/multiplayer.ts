import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import Peer, { DataConnection } from 'peerjs';

export interface LocalSyncPayload {
  x: number;
  y: number;
  distance: number;
  speed: number;
  score: number;
  alive: boolean;
  jumping: boolean;
  sliding: boolean;
  turbo: boolean;
}

interface PlayerNetState extends LocalSyncPayload {
  id: string;
  name: string;
  colorIndex: number;
}

type NetMessage =
  | { type: 'hello'; name: string }
  | { type: 'roster'; players: PlayerNetState[]; routeId: string }
  | { type: 'route'; routeId: string }
  | { type: 'start'; routeId: string; seed: number }
  | { type: 'state'; data: PlayerNetState };

type RemoteAnimName = 'run' | 'jump' | 'slide';

interface RemoteRunnerRig {
  root: THREE.Group;
  modelHolder: THREE.Group;
  bodyGroup: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  shield: THREE.Mesh;
  floorRing: THREE.Mesh;
  tagSprite: THREE.Sprite;
  tagCanvas: HTMLCanvasElement;
  tagCtx: CanvasRenderingContext2D;
  tagTex: THREE.CanvasTexture;
  lastTagText: string;
  runPhase: number;
  hasCustomModel: boolean;
  mixer: THREE.AnimationMixer | null;
  actions: Partial<Record<RemoteAnimName, THREE.AnimationAction>>;
  activeAnim: RemoteAnimName | '';
  estDistance: number;
  initialized: boolean;
  disposed: boolean;
}

export interface MultiplayerCallbacks {
  onRaceStart: (routeId: string, seed: number) => void;
  onRouteChangedByHost: (routeId: string) => void;
  getSelectedRouteId: () => string;
  showToast: (msg: string) => void;
}

const ROOM_PREFIX = 'chennai-runner-v3-';
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PLAYER_COLORS = [0x38bdf8, 0xf43f5e, 0x22c55e, 0xa855f7, 0xf59e0b, 0x14b8a6];

function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

export class MultiplayerManager {
  private readonly scene: THREE.Scene;
  private readonly callbacks: MultiplayerCallbacks;

  private peer: Peer | null = null;
  private hostConn: DataConnection | null = null;
  private guestConns = new Map<string, DataConnection>();

  private role: 'solo' | 'host' | 'guest' = 'solo';
  private roomCode = '';
  private localId = 'local';
  private localName = 'Runner';
  private localColorIndex = 0;
  private nextColorIndex = 1;

  private players = new Map<string, PlayerNetState>();
  private netTimestamps = new Map<string, number>();
  private remoteRigs = new Map<string, RemoteRunnerRig>();
  private clipPromises = new Map<RemoteAnimName, Promise<THREE.AnimationClip | null>>();

  private syncAccum = 0;
  private uiAccum = 0;

  // Injected UI elements (zero index.html / style.css edits required)
  private readonly startBtn: HTMLButtonElement;
  private readonly mpBox: HTMLDivElement;
  private readonly nameInput: HTMLInputElement;
  private readonly setupControls: HTMLDivElement;
  private readonly codeInput: HTMLInputElement;
  private readonly lobbyBox: HTMLDivElement;
  private readonly roomCodeBadge: HTMLSpanElement;
  private readonly copyCodeBtn: HTMLButtonElement;
  private readonly statusText: HTMLDivElement;
  private readonly playerListEl: HTMLDivElement;
  private readonly startRaceBtn: HTMLButtonElement;
  private readonly leaveRoomBtn: HTMLButtonElement;
  private readonly hudBoard: HTMLDivElement;
  private readonly gameoverBoard: HTMLDivElement;

  constructor(scene: THREE.Scene, callbacks: MultiplayerCallbacks) {
    this.scene = scene;
    this.callbacks = callbacks;

    this.localName =
      localStorage.getItem('chennai_runner_name') || `Runner${Math.floor(10 + Math.random() * 89)}`;

    const startCard = document.querySelector('#start-overlay .card') as HTMLDivElement;
    startCard.style.maxHeight = '92dvh';
    startCard.style.overflowY = 'auto';

    this.startBtn = document.getElementById('start-btn') as HTMLButtonElement;
    this.startBtn.textContent = 'START SOLO RUN';

    // 1. Inject Play With Friends Panel into Start Overlay
    this.mpBox = document.createElement('div');
    this.mpBox.style.cssText =
      'background:rgba(30,41,59,0.75);border:1px solid rgba(56,189,248,0.35);border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:8px;text-align:left;';

    const header = document.createElement('div');
    header.style.cssText =
      'display:flex;justify-content:space-between;align-items:center;font-size:11px;font-weight:800;letter-spacing:0.08em;color:#38bdf8;';
    header.innerHTML = '<span>👥 PLAY WITH FRIENDS</span><span>LIVE ROOM</span>';
    this.mpBox.appendChild(header);

    this.nameInput = document.createElement('input');
    this.nameInput.type = 'text';
    this.nameInput.maxLength = 12;
    this.nameInput.value = this.localName;
    this.nameInput.placeholder = 'Your name';
    this.nameInput.style.cssText =
      'width:100%;padding:8px 10px;border-radius:10px;border:1px solid rgba(255,255,255,0.16);background:rgba(15,23,42,0.9);color:#fff;font-size:13px;font-weight:700;outline:none;';
    this.nameInput.oninput = () => {
      const cleaned = this.nameInput.value.trim();
      if (cleaned) {
        this.localName = cleaned;
        localStorage.setItem('chennai_runner_name', cleaned);
      }
    };
    this.mpBox.appendChild(this.nameInput);

    // Setup row: Create Room + Join by Code
    this.setupControls = document.createElement('div');
    this.setupControls.style.cssText = 'display:flex;flex-direction:column;gap:8px;';

    const createBtn = document.createElement('button');
    createBtn.textContent = '➕ CREATE ROOM';
    createBtn.className = 'secondary-btn';
    createBtn.style.cssText =
      'padding:10px;border-radius:10px;border:1px solid rgba(56,189,248,0.5);background:rgba(2,132,199,0.28);color:#e0f2fe;font-size:13px;font-weight:800;cursor:pointer;';
    createBtn.onclick = () => this.createRoom();
    this.setupControls.appendChild(createBtn);

    const joinRow = document.createElement('div');
    joinRow.style.cssText = 'display:flex;gap:6px;';
    this.codeInput = document.createElement('input');
    this.codeInput.type = 'text';
    this.codeInput.maxLength = 4;
    this.codeInput.placeholder = 'CODE (e.g. MAS4)';
    this.codeInput.style.cssText =
      'flex:1;padding:8px 10px;border-radius:10px;border:1px solid rgba(255,255,255,0.16);background:rgba(15,23,42,0.9);color:#fbbf24;font-size:13px;font-weight:800;letter-spacing:0.14em;text-transform:uppercase;outline:none;';

    const joinBtn = document.createElement('button');
    joinBtn.textContent = 'JOIN';
    joinBtn.style.cssText =
      'padding:8px 14px;border-radius:10px;border:none;background:#0ea5e9;color:#fff;font-size:13px;font-weight:800;cursor:pointer;';
    joinBtn.onclick = () => this.joinRoom(this.codeInput.value);

    joinRow.appendChild(this.codeInput);
    joinRow.appendChild(joinBtn);
    this.setupControls.appendChild(joinRow);
    this.mpBox.appendChild(this.setupControls);

    // Lobby box (visible once in a room)
    this.lobbyBox = document.createElement('div');
    this.lobbyBox.style.cssText = 'display:none;flex-direction:column;gap:8px;';

    const codeRow = document.createElement('div');
    codeRow.style.cssText =
      'display:flex;justify-content:space-between;align-items:center;background:rgba(15,23,42,0.9);padding:8px 10px;border-radius:10px;border:1px dashed rgba(250,204,21,0.5);';
    this.roomCodeBadge = document.createElement('span');
    this.roomCodeBadge.style.cssText =
      'font-size:16px;font-weight:900;letter-spacing:0.18em;color:#fbbf24;';
    this.copyCodeBtn = document.createElement('button');
    this.copyCodeBtn.textContent = '📋 COPY';
    this.copyCodeBtn.style.cssText =
      'padding:5px 10px;border-radius:8px;border:none;background:rgba(255,255,255,0.12);color:#fff;font-size:11px;font-weight:800;cursor:pointer;';
    this.copyCodeBtn.onclick = () => {
      navigator.clipboard?.writeText(this.roomCode).catch(() => {});
      this.callbacks.showToast(`📋 Room code ${this.roomCode} copied!`);
    };
    codeRow.appendChild(this.roomCodeBadge);
    codeRow.appendChild(this.copyCodeBtn);
    this.lobbyBox.appendChild(codeRow);

    this.statusText = document.createElement('div');
    this.statusText.style.cssText = 'font-size:11px;color:#94a3b8;font-weight:600;';
    this.lobbyBox.appendChild(this.statusText);

    this.playerListEl = document.createElement('div');
    this.playerListEl.style.cssText = 'display:flex;flex-direction:column;gap:4px;';
    this.lobbyBox.appendChild(this.playerListEl);

    this.startRaceBtn = document.createElement('button');
    this.startRaceBtn.textContent = '🏁 START MULTIPLAYER RACE';
    this.startRaceBtn.className = 'primary-btn';
    this.startRaceBtn.style.padding = '12px';
    this.startRaceBtn.onclick = () => this.hostStartRace();
    this.lobbyBox.appendChild(this.startRaceBtn);

    this.leaveRoomBtn = document.createElement('button');
    this.leaveRoomBtn.textContent = 'LEAVE ROOM';
    this.leaveRoomBtn.className = 'secondary-btn';
    this.leaveRoomBtn.style.cssText =
      'padding:8px;border-radius:10px;border:1px solid rgba(248,113,113,0.4);background:rgba(239,68,68,0.14);color:#fca5a5;font-size:12px;font-weight:700;cursor:pointer;';
    this.leaveRoomBtn.onclick = () => this.leaveRoom();
    this.lobbyBox.appendChild(this.leaveRoomBtn);

    this.mpBox.appendChild(this.lobbyBox);
    startCard.insertBefore(this.mpBox, this.startBtn);

    // 2. Inject Live Race Leaderboard into HUD (top-right under pause button)
    const hud = document.getElementById('hud')!;
    this.hudBoard = document.createElement('div');
    this.hudBoard.style.cssText =
      'position:fixed;top:66px;right:16px;display:none;flex-direction:column;gap:4px;background:rgba(15,23,42,0.82);backdrop-filter:blur(8px);border:1px solid rgba(56,189,248,0.35);border-radius:12px;padding:8px 10px;min-width:150px;pointer-events:none;z-index:5;';
    hud.appendChild(this.hudBoard);

    // 3. Inject Race Standings into Game Over Card
    const gameoverCard = document.querySelector('#gameover-overlay .card') as HTMLDivElement;
    this.gameoverBoard = document.createElement('div');
    this.gameoverBoard.style.cssText =
      'display:none;flex-direction:column;gap:4px;background:rgba(30,41,59,0.75);border:1px solid rgba(56,189,248,0.3);border-radius:12px;padding:10px;text-align:left;';
    const retryBtn = document.getElementById('retry-btn')!;
    gameoverCard.insertBefore(this.gameoverBoard, retryBtn);
  }

  public isInRoom(): boolean {
    return this.role !== 'solo';
  }

  public isHost(): boolean {
    return this.role === 'host';
  }

  public createRoom(): void {
    this.leaveRoom(false);
    this.role = 'host';
    this.roomCode = generateRoomCode();
    this.nextColorIndex = 1;
    this.localColorIndex = 0;

    this.showLobbyUI('Creating room...');

    const peerId = ROOM_PREFIX + this.roomCode;
    const peer = new Peer(peerId);
    this.peer = peer;

    peer.on('open', (id) => {
      this.localId = id;
      this.players.clear();
      this.players.set(id, this.makeInitialState(id, this.localName, this.localColorIndex));
      this.roomCodeBadge.textContent = `ROOM: ${this.roomCode}`;
      this.statusText.textContent = 'Share this 4-letter code with friends, then press Start Race!';
      this.renderLobbyPlayers();
    });

    peer.on('connection', (conn) => {
      this.setupHostConnection(conn);
    });

    peer.on('error', (err) => {
      console.warn('[MP Host Error]', err);
      this.statusText.textContent = `Connection issue (${err.type}). Try Leave & Create again.`;
    });
  }

  public joinRoom(rawCode: string): void {
    const code = rawCode.trim().toUpperCase();
    if (code.length !== 4) {
      this.callbacks.showToast('Enter a 4-letter room code!');
      return;
    }

    this.leaveRoom(false);
    this.role = 'guest';
    this.roomCode = code;
    this.showLobbyUI(`Joining room ${code}...`);

    const peer = new Peer();
    this.peer = peer;

    peer.on('open', (id) => {
      this.localId = id;
      const conn = peer.connect(ROOM_PREFIX + code, { reliable: true });
      this.hostConn = conn;

      conn.on('open', () => {
        this.roomCodeBadge.textContent = `ROOM: ${this.roomCode}`;
        this.statusText.textContent = 'Connected! Waiting for Host to start the race...';
        conn.send({ type: 'hello', name: this.localName } satisfies NetMessage);
      });

      conn.on('data', (raw: unknown) => {
        this.handleGuestMessage(raw as NetMessage);
      });

      conn.on('close', () => {
        this.callbacks.showToast('Host closed the room.');
        this.leaveRoom();
      });

      conn.on('error', (err) => {
        console.warn('[MP Guest Conn Error]', err);
        this.statusText.textContent = 'Could not connect to room. Check the 4-letter code.';
      });
    });

    peer.on('error', (err) => {
      console.warn('[MP Guest Peer Error]', err);
      if (err.type === 'peer-unavailable') {
        this.statusText.textContent = `Room "${code}" not found! Check the code and try again.`;
      } else {
        this.statusText.textContent = `Network error (${err.type}).`;
      }
    });
  }

  private setupHostConnection(conn: DataConnection): void {
    conn.on('data', (raw: unknown) => {
      const msg = raw as NetMessage;
      if (msg.type === 'hello') {
        const colorIdx = this.nextColorIndex % PLAYER_COLORS.length;
        this.nextColorIndex++;
        this.guestConns.set(conn.peer, conn);
        this.players.set(conn.peer, this.makeInitialState(conn.peer, msg.name || 'Friend', colorIdx));
        this.broadcastRoster();
        this.callbacks.showToast(`👋 ${msg.name || 'Friend'} joined!`);
      } else if (msg.type === 'state') {
        const existing = this.players.get(conn.peer);
        if (existing) {
          const updated: PlayerNetState = {
            ...msg.data,
            id: conn.peer,
            name: existing.name,
            colorIndex: existing.colorIndex,
          };
          this.players.set(conn.peer, updated);
          this.netTimestamps.set(conn.peer, performance.now());
          for (const [otherId, otherConn] of this.guestConns.entries()) {
            if (otherId !== conn.peer && otherConn.open) {
              otherConn.send({ type: 'state', data: updated } satisfies NetMessage);
            }
          }
        }
      }
    });

    conn.on('close', () => {
      const left = this.players.get(conn.peer);
      this.guestConns.delete(conn.peer);
      this.players.delete(conn.peer);
      this.netTimestamps.delete(conn.peer);
      this.removeRemoteRig(conn.peer);
      this.broadcastRoster();
      if (left) this.callbacks.showToast(`${left.name} left the room.`);
    });
  }

  private handleGuestMessage(msg: NetMessage): void {
    if (msg.type === 'roster') {
      const incomingIds = new Set<string>();
      for (const p of msg.players) {
        incomingIds.add(p.id);
        this.players.set(p.id, p);
        if (p.id === this.localId) {
          this.localColorIndex = p.colorIndex;
        }
      }
      for (const existingId of Array.from(this.players.keys())) {
        if (!incomingIds.has(existingId)) {
          this.players.delete(existingId);
          this.netTimestamps.delete(existingId);
          this.removeRemoteRig(existingId);
        }
      }
      this.callbacks.onRouteChangedByHost(msg.routeId);
      this.renderLobbyPlayers();
    } else if (msg.type === 'route') {
      this.callbacks.onRouteChangedByHost(msg.routeId);
    } else if (msg.type === 'start') {
      this.resetAllPlayerStats();
      this.callbacks.onRaceStart(msg.routeId, msg.seed);
    } else if (msg.type === 'state') {
      if (msg.data.id !== this.localId) {
        this.players.set(msg.data.id, msg.data);
        this.netTimestamps.set(msg.data.id, performance.now());
      }
    }
  }

  public notifyHostRouteChanged(routeId: string): void {
    if (this.role !== 'host') return;
    this.broadcastToGuests({ type: 'route', routeId });
  }

  public hostStartRace(): void {
    if (this.role !== 'host') return;
    const routeId = this.callbacks.getSelectedRouteId();
    const seed = Math.floor(100000 + Math.random() * 899999);
    this.resetAllPlayerStats();
    this.broadcastToGuests({ type: 'start', routeId, seed });
    this.callbacks.onRaceStart(routeId, seed);
  }

  public leaveRoom(updateUi = true): void {
    for (const conn of this.guestConns.values()) conn.close();
    this.guestConns.clear();
    this.hostConn?.close();
    this.hostConn = null;
    this.peer?.destroy();
    this.peer = null;

    this.role = 'solo';
    this.roomCode = '';
    this.players.clear();
    this.netTimestamps.clear();
    this.clearAllRemoteRigs();

    if (updateUi) {
      this.setupControls.style.display = 'flex';
      this.lobbyBox.style.display = 'none';
      this.startBtn.classList.remove('hidden');
      this.hudBoard.style.display = 'none';
      this.gameoverBoard.style.display = 'none';
    }
  }

  private showLobbyUI(status: string): void {
    this.setupControls.style.display = 'none';
    this.lobbyBox.style.display = 'flex';
    this.startBtn.classList.add('hidden');
    this.roomCodeBadge.textContent = `ROOM: ${this.roomCode}`;
    this.statusText.textContent = status;
    this.startRaceBtn.style.display = this.role === 'host' ? 'block' : 'none';
    this.renderLobbyPlayers();
  }

  private renderLobbyPlayers(): void {
    this.playerListEl.innerHTML = '';
    const list = Array.from(this.players.values());
    for (const p of list) {
      const row = document.createElement('div');
      row.style.cssText =
        'display:flex;align-items:center;justify-content:space-between;background:rgba(15,23,42,0.75);padding:6px 10px;border-radius:8px;font-size:12px;font-weight:700;';
      const colorHex =
        '#' + PLAYER_COLORS[p.colorIndex % PLAYER_COLORS.length].toString(16).padStart(6, '0');
      const isMe = p.id === this.localId;
      const badge = p.colorIndex === 0 ? '👑 HOST' : isMe ? 'YOU' : 'READY';
      row.innerHTML = `<span style="display:flex;align-items:center;gap:6px;"><span style="width:10px;height:10px;border-radius:50%;background:${colorHex};display:inline-block;"></span>${p.name}</span><span style="font-size:10px;color:#94a3b8;">${badge}</span>`;
      this.playerListEl.appendChild(row);
    }

    if (this.role === 'host') {
      this.startRaceBtn.textContent = `🏁 START RACE (${list.length} ${list.length === 1 ? 'PLAYER' : 'PLAYERS'})`;
    }
  }

  private makeInitialState(id: string, name: string, colorIndex: number): PlayerNetState {
    return {
      id,
      name,
      colorIndex,
      x: 0,
      y: 0,
      distance: 0,
      speed: 22,
      score: 0,
      alive: true,
      jumping: false,
      sliding: false,
      turbo: false,
    };
  }

  private resetAllPlayerStats(): void {
    for (const [id, p] of this.players.entries()) {
      this.players.set(id, this.makeInitialState(id, p.name, p.colorIndex));
    }
    this.netTimestamps.clear();
    this.clearAllRemoteRigs();
  }

  private broadcastToGuests(msg: NetMessage): void {
    for (const conn of this.guestConns.values()) {
      if (conn.open) conn.send(msg);
    }
  }

  private broadcastRoster(): void {
    this.renderLobbyPlayers();
    this.broadcastToGuests({
      type: 'roster',
      players: Array.from(this.players.values()),
      routeId: this.callbacks.getSelectedRouteId(),
    });
  }

  /** Load and cache each Mixamo animation clip once for all remote friends */
  private getCachedClip(name: RemoteAnimName, url: string): Promise<THREE.AnimationClip | null> {
    const existing = this.clipPromises.get(name);
    if (existing) return existing;

    const loader = new FBXLoader();
    const promise = new Promise<THREE.AnimationClip | null>((resolve) => {
      loader.load(
        url,
        (animFbx) => {
          if (animFbx.animations.length === 0) {
            resolve(null);
            return;
          }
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
          resolve(clip);
        },
        undefined,
        (err) => {
          console.warn(`[MP] Could not load remote animation ${url}:`, err);
          resolve(null);
        }
      );
    });

    this.clipPromises.set(name, promise);
    return promise;
  }

  /** Replace temporary placeholder with your upgraded Mixamo .fbx character */
  private loadRemoteMixamoModel(rig: RemoteRunnerRig, url: string, fallbackToRun: boolean): void {
    const loader = new FBXLoader();
    loader.load(
      url,
      (character) => {
        if (rig.disposed) return;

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
            this.loadRemoteMixamoModel(rig, '/models/Run.fbx', false);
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

        rig.modelHolder.remove(rig.bodyGroup);
        rig.modelHolder.add(character);
        rig.hasCustomModel = true;
        rig.mixer = new THREE.AnimationMixer(character);

        this.attachRemoteAnim(rig, 'run', '/models/Run.fbx', true);
        this.attachRemoteAnim(rig, 'jump', '/models/Jump.fbx', false);
        this.attachRemoteAnim(rig, 'slide', '/models/Slide.fbx', false);
      },
      undefined,
      (err) => {
        console.warn(`[MP] Could not load remote character ${url}:`, err);
      }
    );
  }

  private attachRemoteAnim(
    rig: RemoteRunnerRig,
    name: RemoteAnimName,
    url: string,
    loop: boolean
  ): void {
    this.getCachedClip(name, url).then((clip) => {
      if (!clip || rig.disposed || !rig.mixer) return;
      const action = rig.mixer.clipAction(clip);
      if (!loop) {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      rig.actions[name] = action;
      if (name === 'run' && rig.activeAnim === '') {
        this.playRemoteAnimation(rig, 'run');
      }
    });
  }

  private playRemoteAnimation(rig: RemoteRunnerRig, name: RemoteAnimName): void {
    const next = rig.actions[name];
    if (!next || rig.activeAnim === name) return;

    const prev = rig.activeAnim ? rig.actions[rig.activeAnim] : undefined;

    // Stop any stale third animation so bones never fight each other
    for (const [key, action] of Object.entries(rig.actions)) {
      if (key !== name && key !== rig.activeAnim && action) {
        action.stop();
      }
    }

    const clipDuration = next.getClip().duration;
    let timeScale = 1.0;
    if (name === 'jump' && clipDuration > 0.1) {
      timeScale = THREE.MathUtils.clamp(clipDuration / 0.72, 1.0, 2.5);
    } else if (name === 'slide' && clipDuration > 0.1) {
      timeScale = THREE.MathUtils.clamp(clipDuration / 0.65, 1.0, 2.5);
    }

    next.stopFading();
    next.enabled = true;
    next.paused = false;
    next.reset();
    next.setEffectiveTimeScale(timeScale);
    next.setEffectiveWeight(1);
    next.play();

    if (prev && prev !== next && prev.enabled) {
      prev.stopFading();
      prev.crossFadeTo(next, 0.08, false);
    }

    rig.activeAnim = name;
  }

  private createRemoteRig(player: PlayerNetState): RemoteRunnerRig {
    const root = new THREE.Group();
    const modelHolder = new THREE.Group();
    const bodyGroup = new THREE.Group();
    const jerseyHex = PLAYER_COLORS[player.colorIndex % PLAYER_COLORS.length];

    const skinMat = new THREE.MeshStandardMaterial({ color: 0xc68642, roughness: 0.65 });
    const shirtMat = new THREE.MeshStandardMaterial({
      color: jerseyHex,
      emissive: jerseyHex,
      emissiveIntensity: 0.25,
      roughness: 0.4,
    });
    const shortsMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.78, 0.36), shirtMat);
    torso.position.y = 1.25;
    torso.castShadow = true;
    bodyGroup.add(torso);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), skinMat);
    head.position.y = 1.88;
    bodyGroup.add(head);

    const legGeo = new THREE.BoxGeometry(0.22, 0.76, 0.24);
    legGeo.translate(0, -0.38, 0);

    const leftLeg = new THREE.Mesh(legGeo, shortsMat);
    leftLeg.position.set(-0.18, 0.86, 0);
    const lShoe = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.34), shoeMat);
    lShoe.position.set(0, -0.76, -0.05);
    leftLeg.add(lShoe);
    bodyGroup.add(leftLeg);

    const rightLeg = new THREE.Mesh(legGeo, shortsMat);
    rightLeg.position.set(0.18, 0.86, 0);
    const rShoe = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.34), shoeMat);
    rShoe.position.set(0, -0.76, -0.05);
    rightLeg.add(rShoe);
    bodyGroup.add(rightLeg);

    const armGeo = new THREE.BoxGeometry(0.18, 0.62, 0.18);
    armGeo.translate(0, -0.31, 0);
    const leftArm = new THREE.Mesh(armGeo, skinMat);
    leftArm.position.set(-0.46, 1.56, 0);
    bodyGroup.add(leftArm);

    const rightArm = new THREE.Mesh(armGeo, skinMat);
    rightArm.position.set(0.46, 1.56, 0);
    bodyGroup.add(rightArm);

    modelHolder.add(bodyGroup);
    root.add(modelHolder);

    const floorRing = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.78, 24),
      new THREE.MeshBasicMaterial({
        color: jerseyHex,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    floorRing.rotation.x = -Math.PI / 2;
    floorRing.position.y = 0.08;
    root.add(floorRing);

    const shield = new THREE.Mesh(
      new THREE.SphereGeometry(1.3, 14, 10),
      new THREE.MeshBasicMaterial({
        color: jerseyHex,
        transparent: true,
        opacity: 0.28,
        wireframe: true,
      })
    );
    shield.position.y = 1.05;
    shield.visible = false;
    root.add(shield);

    const tagCanvas = document.createElement('canvas');
    tagCanvas.width = 256;
    tagCanvas.height = 64;
    const tagCtx = tagCanvas.getContext('2d')!;
    const tagTex = new THREE.CanvasTexture(tagCanvas);
    tagTex.colorSpace = THREE.SRGBColorSpace;

    const tagSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tagTex, transparent: true, depthTest: false })
    );
    tagSprite.scale.set(2.5, 0.62, 1);
    tagSprite.position.set(0, 2.65, 0);
    root.add(tagSprite);

    this.scene.add(root);

    const rig: RemoteRunnerRig = {
      root,
      modelHolder,
      bodyGroup,
      leftLeg,
      rightLeg,
      leftArm,
      rightArm,
      shield,
      floorRing,
      tagSprite,
      tagCanvas,
      tagCtx,
      tagTex,
      lastTagText: '',
      runPhase: Math.random() * Math.PI * 2,
      hasCustomModel: false,
      mixer: null,
      actions: {},
      activeAnim: '',
      estDistance: player.distance,
      initialized: false,
      disposed: false,
    };

    this.updateNametag(rig, player.name, jerseyHex);
    this.loadRemoteMixamoModel(rig, '/models/Character.fbx', true);
    return rig;
  }

  private updateNametag(rig: RemoteRunnerRig, text: string, colorHex: number): void {
    if (rig.lastTagText === text) return;
    rig.lastTagText = text;
    const ctx = rig.tagCtx;
    ctx.clearRect(0, 0, 256, 64);

    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.beginPath();
    ctx.roundRect(12, 8, 232, 48, 22);
    ctx.fill();

    ctx.strokeStyle = '#' + colorHex.toString(16).padStart(6, '0');
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 33);
    rig.tagTex.needsUpdate = true;
  }

  private removeRemoteRig(id: string): void {
    const rig = this.remoteRigs.get(id);
    if (!rig) return;
    rig.disposed = true;
    this.scene.remove(rig.root);
    rig.tagTex.dispose();
    this.remoteRigs.delete(id);
  }

  private clearAllRemoteRigs(): void {
    for (const id of Array.from(this.remoteRigs.keys())) {
      this.removeRemoteRig(id);
    }
  }

  /** Call once per frame during playing or gameover while in a room */
  public update(dt: number, local: LocalSyncPayload, isPlaying: boolean): void {
    if (this.role === 'solo') return;

    const now = performance.now();
    const myState: PlayerNetState = {
      ...local,
      id: this.localId,
      name: this.localName,
      colorIndex: this.localColorIndex,
    };
    this.players.set(this.localId, myState);

    // 1. Broadcast local position at 30Hz for crisp lane switches & jumps
    this.syncAccum += dt;
    if (this.syncAccum >= 0.033) {
      this.syncAccum = 0;
      const packet: NetMessage = { type: 'state', data: myState };
      if (this.role === 'host') {
        this.broadcastToGuests(packet);
      } else if (this.hostConn?.open) {
        this.hostConn.send(packet);
      }
    }

    // 2. Smooth 60 FPS dead-reckoning & animation sync for remote friends
    const alphaX = 1 - Math.exp(-13 * dt);
    const alphaY = 1 - Math.exp(-18 * dt);
    const alphaDist = 1 - Math.exp(-7 * dt);

    for (const [id, p] of this.players.entries()) {
      if (id === this.localId) continue;

      let rig = this.remoteRigs.get(id);
      if (!rig) {
        rig = this.createRemoteRig(p);
        this.remoteRigs.set(id, rig);
      }

      // Predict friend's continuous forward distance between network packets
      const receivedAt = this.netTimestamps.get(id) ?? now;
      const ageSec = Math.min(0.28, Math.max(0, (now - receivedAt) / 1000));
      const targetDist = p.alive ? p.distance + p.speed * ageSec : p.distance;

      if (!rig.initialized) {
        rig.estDistance = targetDist;
        rig.root.position.set(p.x, p.y, -(targetDist - local.distance));
        rig.initialized = true;
      } else {
        if (p.alive) {
          rig.estDistance += p.speed * dt;
        }
        const distError = targetDist - rig.estDistance;
        if (Math.abs(distError) > 10) {
          rig.estDistance = targetDist;
        } else {
          rig.estDistance += distError * alphaDist;
        }
      }

      const relZ = -(rig.estDistance - local.distance);
      const visible = relZ > -135 && relZ < 22;
      rig.root.visible = visible;

      if (visible) {
        const prevX = rig.root.position.x;
        rig.root.position.x = THREE.MathUtils.lerp(rig.root.position.x, p.x, alphaX);
        rig.root.position.y = THREE.MathUtils.lerp(rig.root.position.y, p.y, alphaY);
        rig.root.position.z = relZ;

        // Smooth banking tilt when friend switches lanes
        const tiltTarget = p.alive
          ? THREE.MathUtils.clamp((prevX - rig.root.position.x) * 2.4, -0.24, 0.24)
          : 0;
        rig.modelHolder.rotation.z = THREE.MathUtils.lerp(
          rig.modelHolder.rotation.z,
          tiltTarget,
          alphaX
        );

        rig.shield.visible = p.turbo && p.alive;
        if (rig.shield.visible) rig.shield.rotation.y += dt * 2.4;
        rig.floorRing.visible = p.alive;

        if (rig.hasCustomModel && rig.mixer) {
          if (p.alive) {
            rig.modelHolder.rotation.x = THREE.MathUtils.lerp(
              rig.modelHolder.rotation.x,
              0,
              alphaX
            );
            const targetAnim: RemoteAnimName = p.sliding
              ? 'slide'
              : p.jumping
              ? 'jump'
              : 'run';
            this.playRemoteAnimation(rig, targetAnim);

            if (rig.activeAnim === 'run' && rig.actions.run) {
              rig.actions.run.setEffectiveTimeScale(Math.max(0.6, p.speed / 20));
            }
            rig.mixer.update(dt);
          } else {
            rig.modelHolder.rotation.x = THREE.MathUtils.lerp(
              rig.modelHolder.rotation.x,
              Math.PI / 2,
              1 - Math.exp(-8 * dt)
            );
          }
        } else {
          if (p.alive) {
            rig.runPhase += dt * (p.speed * 0.65);
            const swing = p.jumping ? 0.45 : Math.sin(rig.runPhase) * 0.85;
            rig.leftLeg.rotation.x = swing;
            rig.rightLeg.rotation.x = -swing;
            rig.leftArm.rotation.x = -swing * 0.8;
            rig.rightArm.rotation.x = swing * 0.8;
            rig.bodyGroup.scale.y = THREE.MathUtils.lerp(
              rig.bodyGroup.scale.y,
              p.sliding ? 0.52 : 1,
              alphaX
            );
            rig.bodyGroup.rotation.x = THREE.MathUtils.lerp(
              rig.bodyGroup.rotation.x,
              p.sliding ? -0.55 : 0.12,
              alphaX
            );
          } else {
            rig.bodyGroup.rotation.x = THREE.MathUtils.lerp(
              rig.bodyGroup.rotation.x,
              Math.PI / 2,
              1 - Math.exp(-8 * dt)
            );
          }
        }

        const diffM = Math.round(rig.estDistance - local.distance);
        const tag = p.alive
          ? `${p.name} (${diffM >= 0 ? '+' : ''}${diffM}m)`
          : `💥 ${p.name}`;
        this.updateNametag(rig, tag, PLAYER_COLORS[p.colorIndex % PLAYER_COLORS.length]);
      }
    }

    // 3. Refresh live Race Leaderboard 5 times per second
    this.uiAccum += dt;
    if (this.uiAccum >= 0.2) {
      this.uiAccum = 0;
      this.renderLeaderboards(isPlaying);
    }
  }

  public pushFinalCrashState(local: LocalSyncPayload): void {
    if (this.role === 'solo') return;
    const myState: PlayerNetState = {
      ...local,
      alive: false,
      speed: 0,
      id: this.localId,
      name: this.localName,
      colorIndex: this.localColorIndex,
    };
    this.players.set(this.localId, myState);
    const packet: NetMessage = { type: 'state', data: myState };
    if (this.role === 'host') this.broadcastToGuests(packet);
    else if (this.hostConn?.open) this.hostConn.send(packet);
    this.renderLeaderboards(false);
  }

  private renderLeaderboards(isPlaying: boolean): void {
    const sorted = Array.from(this.players.values()).sort((a, b) => b.distance - a.distance);
    const rowsHtml = sorted
      .map((p, idx) => {
        const colorHex =
          '#' + PLAYER_COLORS[p.colorIndex % PLAYER_COLORS.length].toString(16).padStart(6, '0');
        const status = p.alive ? '🏃' : '💥';
        const highlight = p.id === this.localId ? 'color:#fbbf24;' : 'color:#e2e8f0;';
        return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11px;font-weight:800;${highlight}">
          <span style="display:flex;align-items:center;gap:5px;">
            <span style="color:#94a3b8;">#${idx + 1}</span>
            <span style="width:8px;height:8px;border-radius:50%;background:${colorHex};display:inline-block;"></span>
            <span>${p.name}</span>
          </span>
          <span>${Math.floor(p.distance)}m ${status}</span>
        </div>`;
      })
      .join('');

    const titleHtml = `<div style="font-size:10px;letter-spacing:0.08em;color:#38bdf8;font-weight:800;margin-bottom:2px;">🏁 ROOM ${this.roomCode} LIVE</div>`;

    if (isPlaying) {
      this.hudBoard.style.display = 'flex';
      this.hudBoard.innerHTML = titleHtml + rowsHtml;
      this.gameoverBoard.style.display = 'none';
    } else {
      this.hudBoard.style.display = 'none';
      this.gameoverBoard.style.display = 'flex';
      this.gameoverBoard.innerHTML = titleHtml + rowsHtml;
    }
  }
}