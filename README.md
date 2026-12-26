# Chennai 3D Street Runner (Vite + TypeScript + Three.js)

## Quick Start on Windows (D: Drive)

1. Extract this folder to `D:\chennai-runner`
2. Open PowerShell or Command Prompt and run:

```powershell
D:
cd D:\chennai-runner
npm install
npm run dev
```

3. Open the local URL shown in your terminal (usually `http://localhost:5173`).

## Project Structure

- `src/main.ts` — Scene setup, chase camera, swipe & keyboard controls, game loop, saved high scores
- `src/player.ts` — 3-lane movement, jump/slide physics, and automatic `GLTFLoader` hook for `public/models/runner.glb`
- `src/terrain.ts` — Live Web Mercator Chennai map tiles (Street / Satellite / Night), translucent road, red-and-white curbs, and roadside buildings
- `src/obstacles.ts` — Share auto, MTC bus, monsoon puddle, CMRL overhead gate, coins, and filter coffee power-up
- `src/routes.ts` — Real GPS coordinates for Anna Salai, Marina Beach, OMR, and T. Nagar
- `public/models/` — Drop your `.glb` 3D character and vehicle models here
