DROP YOUR 3D MODELS (.glb) IN THIS FOLDER!

1. Character replacement (Automatic):
   - Export a rigged character with Run, Jump, and Slide animations from Mixamo/Blender as:
     runner.glb
   - Place it right here: D:\chennai-runner\public\models\runner.glb
   - Reload the browser — src/player.ts will automatically detect and animate it!

2. Vehicles & Chennai props:
   - Place custom .glb models (e.g., auto.glb, mtc_bus.glb, palm_tree.glb) here
   - Load them in src/obstacles.ts or src/terrain.ts using GLTFLoader.
