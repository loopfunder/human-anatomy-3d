# Bundle Format: Ten Thousand Blender Objects

Each contribution lives under `parts/<id>/` (`o0001` through `o10000`) and contains exactly two UTF-8 files (at most 2 MiB combined):

1. `part.gltf`: self-contained glTF 2.0 JSON with embedded base64 data URIs (zero external URIs or texture links), grounded flat at `Y = 0` inside the slot's declared footprint and height envelope.
2. `part.json`: JSON metadata object with exact keys `title`, `note`, `licence` (`"CC0-1.0"`), `tool`, and `tool_version`.
