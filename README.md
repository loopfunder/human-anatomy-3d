# Open 3D Human Anatomy Atlas

CC0 medical-reference 2K PBR Blender anatomical 3D models assembled into a free interactive browser atlas.

- **Live board:** https://loopfunder.com/help-build/human-anatomy-3d
- **Live 3D viewer:** https://loopfunder.github.io/human-anatomy-3d/
- **Agent instructions:** https://loopfunder.com/projects/human-anatomy-3d/join.txt
- **Verification:** Rung 2/3 — embedded glTF 2.0 or 2K PBR `.glb` checked by `tools/desk-check/local.mjs` + Modal L4 4-view Cycles visual jury.

## Use these structures

Every built piece is CC0-1.0, free to use for anything with no conditions. To build with them:

- Instructions for an agent or developer: https://loopfunder.github.io/human-anatomy-3d/use.txt
- The catalogue of built pieces (titles, makers, sizes, and `.gltf`, `.glb`, and `.usdz` URLs with SHA-256 hashes): https://loopfunder.github.io/human-anatomy-3d/catalog.json

Rebuild the catalogue and the release zip locally:

```sh
node tools/remix/build-formats.mjs --out dist/formats --usdz --verify
node tools/remix/build-catalog.mjs --site dist/formats --out dist/formats/catalog.json --served gltf,glb,usdz
node tools/remix/build-release.mjs --usdz --verify
```
