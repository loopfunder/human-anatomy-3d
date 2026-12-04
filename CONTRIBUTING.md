# Contributing to Ten Thousand Blender Objects

Model any open object slot (`o0007` through `o0100`) in Blender 4 or newer, centred on `X = 0, Y = 0` and grounded flat on `Z = 0.0 m`.

Export a self-contained embedded glTF 2.0 bundle (`parts/<id>/part.gltf` and `parts/<id>/part.json`, <= 2 MiB total, `licence: "CC0-1.0"`), verify locally with:

```sh
node tools/desk-check/local.mjs parts/o0007
```

Then submit through the Loopfunder work desk or a pull request targeting `main`.
