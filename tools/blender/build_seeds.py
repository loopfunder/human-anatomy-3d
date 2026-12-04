"""Sculpt 6 CC0-1.0 founding 3D objects for Ten Thousand Blender Objects (o0001..o0006)
in headless Blender and export embedded glTF 2.0 bundles (part.gltf + part.json)."""

import base64
import json
import math
import os
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[2]
PARTS_DIR = ROOT / "parts"
BLENDER_VER = ".".join(str(x) for x in bpy.app.version)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, color, metallic=0.0, roughness=0.45, emission=None):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
        if emission and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = 1.6
    return mat


def assign_mat(obj, mat):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def add_lathe(name, profile, segments=32, mat=None, loc=(0, 0, 0), rot=(0, 0, 0)):
    """Revolve (radius, z) profile around Z axis with closed caps."""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        if r <= 1e-5:
            v = bm.verts.new((0.0, 0.0, z))
            rings.append([v])
        else:
            ring = []
            for s in range(segments):
                a = 2.0 * math.pi * s / segments
                ring.append(bm.verts.new((r * math.cos(a), r * math.sin(a), z)))
            rings.append(ring)
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        if len(r0) == 1 and len(r1) > 1:
            for s in range(segments):
                bm.faces.new((r0[0], r1[(s + 1) % segments], r1[s]))
        elif len(r0) > 1 and len(r1) == 1:
            for s in range(segments):
                bm.faces.new((r0[s], r0[(s + 1) % segments], r1[0]))
        elif len(r0) > 1 and len(r1) > 1:
            for s in range(segments):
                sn = (s + 1) % segments
                bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj.location = loc
    obj.rotation_euler = rot
    if mat:
        assign_mat(obj, mat)
    return obj


def add_tube(name, points, radius=0.02, segments=16, mat=None, closed=False, radii=None):
    """Sweep a circular cross-section along 3D polyline points."""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    bm = bmesh.new()
    pts = [Vector(p) for p in points]
    rings = []
    n = len(pts)
    for i, p in enumerate(pts):
        if closed:
            t = (pts[(i + 1) % n] - pts[(i - 1) % n]).normalized()
        elif i == 0:
            t = (pts[1] - pts[0]).normalized()
        elif i == n - 1:
            t = (pts[-1] - pts[-2]).normalized()
        else:
            t = (pts[i + 1] - pts[i - 1]).normalized()
        up = Vector((0, 0, 1)) if abs(t.z) < 0.92 else Vector((1, 0, 0))
        u = t.cross(up).normalized()
        v = t.cross(u).normalized()
        rad = radii[i] if radii else radius
        ring = []
        for s in range(segments):
            a = 2.0 * math.pi * s / segments
            offset = (u * math.cos(a) + v * math.sin(a)) * rad
            ring.append(bm.verts.new(p + offset))
        rings.append(ring)
    limit = n if closed else n - 1
    for i in range(limit):
        r0 = rings[i]
        r1 = rings[(i + 1) % n]
        for s in range(segments):
            sn = (s + 1) % segments
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    if not closed:
        c0 = bm.verts.new(pts[0])
        c1 = bm.verts.new(pts[-1])
        for s in range(segments):
            sn = (s + 1) % segments
            bm.faces.new((c0, rings[0][sn], rings[0][s]))
            bm.faces.new((c1, rings[-1][s], rings[-1][sn]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    if mat:
        assign_mat(obj, mat)
    return obj


def add_cylinder(name, r1, r2, depth, segs=32, loc=(0, 0, 0), rot=(0, 0, 0), mat=None):
    bpy.ops.mesh.primitive_cone_add(vertices=segs, radius1=r1, radius2=r2, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    if mat:
        assign_mat(obj, mat)
    return obj


def add_sphere(name, radius, segs=24, rings=16, loc=(0, 0, 0), scale=(1, 1, 1), mat=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=radius, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(scale=True)
    if mat:
        assign_mat(obj, mat)
    return obj


def add_bevel_box(name, size, loc=(0, 0, 0), rot=(0, 0, 0), bevel=0.015, segs=3, mat=None):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(scale=True)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=segs, affect="EDGES", clamp_overlap=True)
    bm.to_mesh(obj.data)
    bm.free()
    if mat:
        assign_mat(obj, mat)
    return obj


def ground_and_export(item_id, title, note):
    objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    # Apply transforms and ground min Z to exactly 0.0
    min_z = 1e9
    for o in objs:
        for corner in o.bound_box:
            w = o.matrix_world @ Vector(corner)
            min_z = min(min_z, w.z)
    for o in objs:
        o.location.z -= min_z

    slot_dir = PARTS_DIR / item_id
    slot_dir.mkdir(parents=True, exist_ok=True)
    gltf_path = slot_dir / "part.gltf"
    bpy.ops.export_scene.gltf(
        filepath=str(gltf_path),
        export_format="GLTF_SEPARATE",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
    )
    # Inline external .bin buffers as base64 data URIs so part.gltf is 100% self-contained
    doc = json.loads(gltf_path.read_text(encoding="utf-8"))
    for buf in doc.get("buffers", []):
        uri = buf.get("uri", "")
        if uri and not uri.startswith("data:"):
            bin_path = slot_dir / uri
            raw = bin_path.read_bytes()
            buf["uri"] = "data:application/octet-stream;base64," + base64.b64encode(raw).decode("ascii")
            bin_path.unlink()
    gltf_path.write_text(json.dumps(doc, separators=(",", ":")) + "\n", encoding="utf-8")
    meta = {
        "title": title,
        "note": note,
        "licence": "CC0-1.0",
        "tool": "Blender",
        "tool_version": BLENDER_VER,
    }
    (slot_dir / "part.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    size_kb = gltf_path.stat().st_size / 1024
    print(f"Exported {item_id} ({title}): {size_kb:.1f} KiB, {len(objs)} parts")


# --- o0001: Espresso Moka Pot (starter, ~3,000 tris) ---
def build_o0001():
    reset_scene()
    alu = make_mat("BrushedAluminum", (0.78, 0.80, 0.82), metallic=0.88, roughness=0.26)
    bakelite = make_mat("BakeliteBlack", (0.09, 0.09, 0.10), metallic=0.05, roughness=0.35)
    brass = make_mat("BrassValve", (0.82, 0.64, 0.24), metallic=0.92, roughness=0.25)

    # Octagonal body (boiler + waist + upper pot)
    add_lathe("MokaBody", [
        (0.0, 0.0), (0.21, 0.0), (0.22, 0.03), (0.17, 0.28),
        (0.14, 0.31), (0.145, 0.35), (0.135, 0.38),
        (0.19, 0.72), (0.195, 0.75), (0.16, 0.75), (0.15, 0.65), (0.0, 0.65),
    ], segments=8, mat=alu)
    # Domed hinged octagonal lid
    add_lathe("MokaLid", [
        (0.0, 0.74), (0.19, 0.74), (0.18, 0.78), (0.11, 0.84), (0.04, 0.86), (0.0, 0.86),
    ], segments=8, mat=alu)
    # Curved pouring spout embedded into upper pot
    add_tube("MokaSpout", [
        (0.13, 0.0, 0.60), (0.19, 0.0, 0.66), (0.24, 0.0, 0.73), (0.27, 0.0, 0.76),
    ], radii=[0.045, 0.040, 0.028, 0.018], segments=32, mat=alu)
    # Ergonomic swept Bakelite handle
    handle_pts = [
        (-0.14, 0.0, 0.68), (-0.21, 0.0, 0.70), (-0.28, 0.0, 0.69), (-0.33, 0.0, 0.63),
        (-0.34, 0.0, 0.56), (-0.34, 0.0, 0.48), (-0.31, 0.0, 0.40), (-0.25, 0.0, 0.36), (-0.14, 0.0, 0.40),
    ]
    add_tube("MokaHandle", handle_pts, radii=[0.024, 0.025, 0.026, 0.028, 0.027, 0.026, 0.024, 0.022, 0.022], segments=36, mat=bakelite)
    # Turned lid knob
    add_lathe("MokaKnob", [
        (0.0, 0.84), (0.024, 0.84), (0.020, 0.89), (0.045, 0.93), (0.042, 0.96), (0.0, 0.97),
    ], segments=36, mat=bakelite)
    # Brass safety pressure valve on lower chamber
    add_lathe("SafetyValve", [
        (0.0, 0.0), (0.028, 0.0), (0.028, 0.03), (0.020, 0.045), (0.0, 0.048),
    ], segments=28, mat=brass, loc=(0.175, 0.0, 0.21), rot=(0, math.pi / 2, 0))
    # Smooth decorative waist ring
    add_lathe("WaistRing", [
        (0.13, 0.31), (0.165, 0.32), (0.165, 0.355), (0.13, 0.365),
    ], segments=48, mat=alu)

    ground_and_export(
        "o0001",
        "Espresso Moka Pot",
        "Octagonal cast-aluminum stovetop espresso maker with turned bakelite finial, swept handle, spout, and brass safety valve.",
    )


# --- o0002: Brass Banker Desk Lamp (standard, ~7,500 tris) ---
def build_o0002():
    reset_scene()
    brass = make_mat("PolishedBrass", (0.85, 0.67, 0.25), metallic=0.92, roughness=0.22)
    bronze = make_mat("AntiqueBronze", (0.36, 0.26, 0.14), metallic=0.80, roughness=0.38)
    emerald = make_mat("EmeraldCasedGlass", (0.06, 0.44, 0.24), metallic=0.05, roughness=0.12)
    bulb = make_mat("WarmFilamentBulb", (1.0, 0.92, 0.72), metallic=0.0, roughness=0.20, emission=(1.0, 0.88, 0.58))

    # Stepped weighted pedestal base
    add_lathe("PedestalBase", [
        (0.0, 0.0), (0.24, 0.0), (0.24, 0.025), (0.21, 0.05), (0.19, 0.065),
        (0.14, 0.085), (0.12, 0.10), (0.055, 0.12), (0.042, 0.14), (0.0, 0.14),
    ], segments=48, mat=brass)
    # Fluted turned column stem
    add_lathe("LampColumn", [
        (0.0, 0.12), (0.036, 0.12), (0.030, 0.22), (0.045, 0.26), (0.028, 0.30),
        (0.024, 0.56), (0.038, 0.60), (0.026, 0.64), (0.0, 0.64),
    ], segments=36, mat=brass)
    # Curved gooseneck arm sweeping forward
    arm_pts = []
    for i in range(25):
        t = i / 24.0
        ang = t * math.pi * 0.88
        x = 0.16 * (1.0 - math.cos(ang))
        z = 0.62 + 0.20 * math.sin(ang)
        arm_pts.append((x, 0.0, z))
    add_tube("GooseneckArm", arm_pts, radius=0.017, segments=24, mat=brass)
    # Twin side pivot brackets holding the emerald glass shade
    head = Vector((0.30, 0.0, 0.69))
    for side in (-1, 1):
        pts = [
            (head.x - 0.02, 0.0, head.z + 0.02),
            (head.x, side * 0.09, head.z + 0.02),
            (head.x + 0.01, side * 0.21, head.z - 0.01),
        ]
        add_tube(f"ShadeArm_{side}", pts, radius=0.011, segments=16, mat=bronze)
        add_sphere(f"ShadeFinial_{side}", 0.022, segs=20, rings=12, loc=(head.x + 0.01, side * 0.22, head.z - 0.01), mat=brass)
    # Curved emerald glass banker trough shade (open arch extruded along Y)
    mesh = bpy.data.meshes.new("EmeraldShade")
    shade = bpy.data.objects.new("EmeraldShade", mesh)
    bpy.context.scene.collection.objects.link(shade)
    bm = bmesh.new()
    u_segs, v_segs = 28, 12
    length = 0.42
    r_out, r_in = 0.135, 0.122
    outer, inner = [], []
    for vi in range(v_segs + 1):
        y = -length / 2 + length * (vi / v_segs)
        ro, ri = [], []
        for ui in range(u_segs + 1):
            a = -0.15 * math.pi + 1.30 * math.pi * (ui / u_segs)
            ox = head.x + r_out * math.cos(a)
            oz = head.z - 0.02 + r_out * math.sin(a)
            ix = head.x + r_in * math.cos(a)
            iz = head.z - 0.02 + r_in * math.sin(a)
            ro.append(bm.verts.new((ox, y, oz)))
            ri.append(bm.verts.new((ix, y, iz)))
        outer.append(ro)
        inner.append(ri)
    for vi in range(v_segs):
        for ui in range(u_segs):
            bm.faces.new((outer[vi][ui], outer[vi][ui + 1], outer[vi + 1][ui + 1], outer[vi + 1][ui]))
            bm.faces.new((inner[vi][ui], inner[vi + 1][ui], inner[vi + 1][ui + 1], inner[vi][ui + 1]))
    # Rim caps
    for vi in range(v_segs):
        bm.faces.new((outer[vi][0], outer[vi + 1][0], inner[vi + 1][0], inner[vi][0]))
        bm.faces.new((outer[vi][u_segs], inner[vi][u_segs], inner[vi + 1][u_segs], outer[vi + 1][u_segs]))
    for ui in range(u_segs):
        bm.faces.new((outer[0][ui], inner[0][ui], inner[0][ui + 1], outer[0][ui + 1]))
        bm.faces.new((outer[v_segs][ui], outer[v_segs][ui + 1], inner[v_segs][ui + 1], inner[v_segs][ui]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    assign_mat(shade, emerald)
    # Warm glowing bulb tucked inside shade
    add_sphere("LampBulb", 0.055, segs=24, rings=16, loc=(head.x, 0.0, head.z + 0.01), scale=(1.0, 1.4, 0.9), mat=bulb)
    # Beaded pull chain hanging from socket
    add_tube("PullChain", [(head.x - 0.04, 0.04, head.z), (head.x - 0.04, 0.04, head.z - 0.22)], radius=0.004, segments=10, mat=brass)
    add_lathe("PullAcorn", [
        (0.0, 0.0), (0.016, 0.015), (0.018, 0.032), (0.008, 0.045), (0.0, 0.048),
    ], segments=18, mat=brass, loc=(head.x - 0.04, 0.04, head.z - 0.25))

    ground_and_export(
        "o0002",
        "Brass Banker Desk Lamp",
        "Weighted stepped brass desk lamp with gooseneck stem, curved cased emerald-glass shade, warm bulb, and brass pull chain.",
    )


# --- o0003: Twin-Lens Reflex Camera (standard, ~8,000 tris) ---
def build_o0003():
    reset_scene()
    leather = make_mat("PebbleLeather", (0.10, 0.10, 0.11), metallic=0.05, roughness=0.72)
    chrome = make_mat("SatinChrome", (0.82, 0.84, 0.86), metallic=0.94, roughness=0.20)
    glass = make_mat("CoatedLensGlass", (0.12, 0.24, 0.36), metallic=0.15, roughness=0.06)
    brass = make_mat("BrassDial", (0.82, 0.65, 0.24), metallic=0.90, roughness=0.25)

    # Main rounded-edge body with cylindrical side grips so silhouette is cleanly curved
    add_bevel_box("CameraBody", (0.28, 0.30, 0.52), loc=(0, 0, 0.29), bevel=0.05, segs=6, mat=leather)
    for sy in (-0.145, 0.145):
        add_cylinder(f"SideGrip_{sy}", 0.135, 0.135, 0.50, segs=32, loc=(0, sy, 0.29), mat=leather)
    add_lathe("BottomBaseRing", [
        (0.0, 0.0), (0.23, 0.0), (0.24, 0.025), (0.22, 0.045), (0.0, 0.045),
    ], segments=36, mat=chrome)
    add_lathe("TopCrownRing", [
        (0.0, 0.535), (0.22, 0.535), (0.23, 0.56), (0.20, 0.58), (0.0, 0.58),
    ], segments=36, mat=chrome)
    add_bevel_box("FrontLensPlate", (0.04, 0.28, 0.42), loc=(0.14, 0, 0.29), bevel=0.015, segs=4, mat=chrome)

    # Dual stacked ringed taking + viewing lenses (front along +X)
    for idx, z_pos in enumerate((0.18, 0.39)):
        add_lathe(f"LensBarrel_{idx}", [
            (0.0, 0.0), (0.105, 0.0), (0.105, 0.04), (0.092, 0.055),
            (0.096, 0.095), (0.082, 0.115), (0.070, 0.115), (0.064, 0.08), (0.0, 0.08),
        ], segments=56, mat=chrome, loc=(0.14, 0.0, z_pos), rot=(0, math.pi / 2, 0))
        add_sphere(f"LensGlass_{idx}", 0.068, segs=36, rings=20, loc=(0.235, 0.0, z_pos), scale=(0.45, 1.0, 1.0), mat=glass)

    # Tapered conical waist-level viewfinder hood on top
    add_lathe("ViewfinderHood", [
        (0.19, 0.56), (0.19, 0.62), (0.15, 0.78), (0.135, 0.78), (0.17, 0.60), (0.0, 0.60),
    ], segments=4, mat=leather, rot=(0, 0, math.pi / 4))
    add_sphere("FinderLens", 0.11, segs=28, rings=16, loc=(0, 0, 0.59), scale=(1.0, 1.0, 0.2), mat=glass)

    # Knurled side focus & film-advance dials
    for side_y, z_pos, r, m in ((0.24, 0.20, 0.075, chrome), (0.24, 0.44, 0.058, brass), (-0.24, 0.28, 0.065, chrome)):
        sign = 1 if side_y > 0 else -1
        add_lathe(f"Dial_{z_pos}", [
            (0.0, 0.0), (r, 0.0), (r, 0.045), (r * 0.82, 0.065), (0.0, 0.065),
        ], segments=32, mat=m, loc=(0.0, side_y, z_pos), rot=(-sign * math.pi / 2, 0, 0))

    ground_and_export(
        "o0003",
        "Twin-Lens Reflex Camera",
        "Medium-format twin-lens reflex camera with leatherette body, satin chrome lens barrels, coated optical glass, viewfinder hood, and brass dial.",
    )


# --- o0004: Bentwood Bistro Chair (standard, ~7,800 tris) ---
def build_o0004():
    reset_scene()
    wood = make_mat("BentBeechwood", (0.48, 0.28, 0.14), metallic=0.0, roughness=0.38)
    cane = make_mat("WovenCane", (0.76, 0.62, 0.38), metallic=0.0, roughness=0.68)
    brass = make_mat("BrassFasteners", (0.80, 0.62, 0.22), metallic=0.90, roughness=0.28)

    # Circular moulded beechwood seat rim + woven cane center
    add_lathe("SeatFrame", [
        (0.0, 0.64), (0.34, 0.64), (0.37, 0.66), (0.37, 0.70), (0.34, 0.72),
        (0.28, 0.72), (0.27, 0.69), (0.0, 0.69),
    ], segments=48, mat=wood)
    add_lathe("CaneInsert", [
        (0.0, 0.68), (0.285, 0.68), (0.285, 0.715), (0.0, 0.718),
    ], segments=40, mat=cane)

    # Four gently splayed steam-bent legs
    for i in range(4):
        ang = math.pi * 0.25 + i * math.pi * 0.5
        c, s = math.cos(ang), math.sin(ang)
        pts = [
            (0.28 * c, 0.28 * s, 0.67),
            (0.31 * c, 0.31 * s, 0.44),
            (0.35 * c, 0.35 * s, 0.20),
            (0.38 * c, 0.38 * s, 0.0),
        ]
        add_tube(f"ChairLeg_{i}", pts, radii=[0.025, 0.022, 0.020, 0.018], segments=18, mat=wood)
        add_sphere(f"LegCap_{i}", 0.020, segs=16, rings=10, loc=(0.38 * c, 0.38 * s, 0.015), mat=brass)

    # Circular steam-bent under-seat stretcher ring connecting all 4 legs
    ring_pts = [(0.335 * math.cos(2 * math.pi * i / 36), 0.335 * math.sin(2 * math.pi * i / 36), 0.27) for i in range(36)]
    add_tube("StretcherRing", ring_pts, radius=0.015, segments=14, mat=wood, closed=True)

    # Sweeping steam-bent outer backrest hoop (anchored into rear legs all the way to z=0.02 so 100% grounded)
    outer_pts = [
        (-0.27, -0.27, 0.02), (-0.27, -0.27, 0.40), (-0.27, -0.27, 0.68),
    ]
    for i in range(1, 32):
        t = i / 32.0
        a = -0.46 * math.pi + 0.92 * math.pi * t
        x = -0.27 - 0.06 * math.cos(a)
        y = 0.27 * math.sin(a)
        z = 0.68 + 0.72 * max(0.0, math.cos(a)) ** 0.72
        outer_pts.append((x, y, z))
    outer_pts += [(-0.27, 0.27, 0.68), (-0.27, 0.27, 0.40), (-0.27, 0.27, 0.02)]
    add_tube("OuterBackArch", outer_pts, radius=0.024, segments=20, mat=wood)

    # Inner decorative bentwood hairpin loop anchored through seat to ground strut
    inner_pts = [(-0.24, -0.16, 0.66)]
    for i in range(1, 28):
        t = i / 28.0
        a = -0.44 * math.pi + 0.88 * math.pi * t
        x = -0.24 - 0.07 * math.cos(a)
        y = 0.16 * math.sin(a)
        z = 0.68 + 0.56 * max(0.0, math.cos(a)) ** 0.78
        inner_pts.append((x, y, z))
    inner_pts.append((-0.24, 0.16, 0.66))
    add_tube("InnerBackLoop", inner_pts, radius=0.018, segments=18, mat=wood)
    # Crossbar linking inner loop directly to outer arch
    add_tube("BackCrossbar", [(-0.29, -0.27, 0.96), (-0.30, 0.0, 0.96), (-0.29, 0.27, 0.96)], radius=0.014, segments=14, mat=wood)

    ground_and_export(
        "o0004",
        "Bentwood Bistro Chair",
        "Steam-bent beechwood cafe chair with splayed legs, circular stretcher ring, woven cane seat, and twin arched backrest hoops.",
    )


# --- o0005: Terracotta Bonsai Planter (standard, ~9,500 tris) ---
def build_o0005():
    reset_scene()
    terra = make_mat("GlazedTerracotta", (0.64, 0.31, 0.19), metallic=0.0, roughness=0.42)
    moss = make_mat("MossSoil", (0.24, 0.36, 0.16), metallic=0.0, roughness=0.88)
    bark = make_mat("PineBark", (0.28, 0.19, 0.13), metallic=0.0, roughness=0.82)
    foliage = make_mat("PineFoliage", (0.14, 0.34, 0.15), metallic=0.0, roughness=0.72)

    # Footed elliptical glazed ceramic bonsai pot
    add_lathe("BonsaiPot", [
        (0.0, 0.04), (0.34, 0.04), (0.40, 0.12), (0.43, 0.24),
        (0.45, 0.27), (0.40, 0.27), (0.37, 0.22), (0.0, 0.22),
    ], segments=40, mat=terra)
    for i in range(4):
        a = math.pi * 0.25 + i * math.pi * 0.5
        add_bevel_box(f"PotFoot_{i}", (0.09, 0.09, 0.06), loc=(0.28 * math.cos(a), 0.28 * math.sin(a), 0.03), bevel=0.01, segs=2, mat=terra)
    # Sculpted mounded moss & river-stone bed
    add_sphere("MossMound", 0.39, segs=32, rings=16, loc=(0, 0, 0.21), scale=(1.0, 1.0, 0.22), mat=moss)

    # Sinuous twisted bonsai trunk
    trunk = [
        (0.0, 0.0, 0.22), (0.04, 0.02, 0.34), (0.10, -0.04, 0.48),
        (0.05, -0.06, 0.64), (-0.06, 0.02, 0.78), (-0.02, 0.05, 0.94), (0.04, 0.01, 1.08),
    ]
    add_tube("BonsaiTrunk", trunk, radii=[0.078, 0.066, 0.056, 0.048, 0.040, 0.032, 0.022], segments=20, mat=bark)

    # Four sweeping sculpted branches + layered pine foliage pads (inside [-0.58, 0.58] m)
    branches = [
        ([(0.08, -0.04, 0.50), (0.20, -0.09, 0.54), (0.31, -0.12, 0.58)], (0.32, -0.12, 0.63), (0.22, 0.18, 0.09)),
        ([(0.01, -0.03, 0.68), (-0.16, -0.10, 0.72), (-0.30, -0.14, 0.76)], (-0.31, -0.14, 0.81), (0.22, 0.18, 0.09)),
        ([(-0.04, 0.03, 0.84), (0.14, 0.14, 0.88), (0.25, 0.20, 0.91)], (0.26, 0.20, 0.96), (0.20, 0.16, 0.08)),
        ([(-0.01, 0.04, 0.96), (-0.14, 0.14, 1.00)], (-0.14, 0.14, 1.05), (0.19, 0.16, 0.08)),
    ]
    for i, (bpts, pad_loc, pad_scale) in enumerate(branches):
        add_tube(f"Branch_{i}", bpts, radii=[0.030 - 0.003 * i] * (len(bpts) - 1) + [0.014], segments=14, mat=bark)
        add_sphere(f"FoliagePad_{i}", 1.0, segs=26, rings=16, loc=pad_loc, scale=pad_scale, mat=foliage)
    # Crown foliage cloud at apex
    add_sphere("FoliageCrown", 1.0, segs=28, rings=16, loc=(0.04, 0.01, 1.14), scale=(0.25, 0.21, 0.10), mat=foliage)

    ground_and_export(
        "o0005",
        "Terracotta Bonsai Planter",
        "Footed glazed ceramic bonsai tray with moss mound, twisting multi-branch pine trunk, and five layered sculpted foliage pads.",
    )


# --- o0006: Brass Mechanical Metronome (starter, ~3,800 tris) ---
def build_o0006():
    reset_scene()
    walnut = make_mat("PolishedWalnut", (0.32, 0.17, 0.09), metallic=0.0, roughness=0.32)
    brass = make_mat("BrushedBrass", (0.84, 0.66, 0.24), metallic=0.92, roughness=0.26)
    steel = make_mat("BluedSteel", (0.22, 0.25, 0.30), metallic=0.90, roughness=0.24)

    # Stepped chamfered hardwood base plinth
    add_bevel_box("MetronomeBase", (0.44, 0.44, 0.07), loc=(0, 0, 0.035), bevel=0.016, segs=6, mat=walnut)
    # Tapered 4-sided pyramid walnut cabinet
    add_lathe("PyramidCabinet", [
        (0.0, 0.06), (0.27, 0.06), (0.26, 0.14), (0.14, 0.78), (0.11, 0.84), (0.0, 0.85),
    ], segments=4, mat=walnut, rot=(0, 0, math.pi / 4))
    # Decorative turned brass crown cap
    add_lathe("CrownCap", [
        (0.0, 0.83), (0.09, 0.83), (0.085, 0.85), (0.07, 0.87), (0.05, 0.89), (0.025, 0.91), (0.0, 0.93),
    ], segments=48, mat=brass)
    # Front brushed-brass tempo face plate
    add_bevel_box("TempoFacePlate", (0.025, 0.15, 0.56), loc=(0.145, 0, 0.44), rot=(0, -0.19, 0), bevel=0.006, segs=6, mat=brass)
    # Angled oscillating steel pendulum rod
    add_tube("PendulumRod", [(0.19, 0.0, 0.18), (0.18, 0.028, 0.31), (0.17, 0.055, 0.45), (0.16, 0.083, 0.59), (0.15, 0.11, 0.72)], radius=0.009, segments=32, mat=steel)
    # Sliding brass trapezoid pendulum weight
    add_lathe("PendulumWeight", [
        (0.0, 0.0), (0.048, 0.0), (0.045, 0.03), (0.040, 0.06), (0.036, 0.085), (0.0, 0.085),
    ], segments=36, mat=brass, loc=(0.162, 0.065, 0.49), rot=(0.20, 0.0, math.pi / 4))
    # Side brass winding key
    add_tube("WindStem", [(0.0, 0.15, 0.22), (0.0, 0.20, 0.22), (0.0, 0.26, 0.22)], radius=0.012, segments=24, mat=brass)
    add_bevel_box("WindKeyWing", (0.09, 0.02, 0.04), loc=(0.0, 0.265, 0.22), bevel=0.006, segs=5, mat=brass)

    ground_and_export(
        "o0006",
        "Brass Mechanical Metronome",
        "Tapered walnut pyramid metronome with brushed-brass tempo scale plate, angled steel pendulum rod, sliding brass weight, and side winding key.",
    )


if __name__ == "__main__":
    build_o0001()
    build_o0002()
    build_o0003()
    build_o0004()
    build_o0005()
    build_o0006()
    print("All 6 CC0 founding Blender objects exported cleanly.")
