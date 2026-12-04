# Security Model: Ten Thousand Blender Objects

Ten Thousand Blender Objects accepts **Rung 1 UTF-8 text bundles only** (`parts/<id>/part.gltf` and `part.json`, capped at 2 MiB total). Contributions are parsed statically in pure Node inside a network-isolated, read-only Node 22 sandbox; nothing from a submission is imported, executed, or passed to Blender in production intake. `.github/workflows/main.yml` publishes only `parts/index.json` and each slot's `part.gltf` and `part.json`, and all page text renders via `textContent`.
