"""Procedural Blender 5.3+ generator for Open 3D Human Anatomy Atlas slot o0003:
Thoracic Ribcage and Sternum (CC0-1.0).

Run standalone:
  blender -b --factory-startup --python-exit-code 1 -P parts/o0003/build.py -- --out /tmp/o0003.gltf
"""

import base64
import json
import math
import struct
import sys
import tempfile
from pathlib import Path

import bmesh
import bpy
import mathutils


def _clear_scene():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for mesh in list(bpy.data.meshes):
        bpy.data.meshes.remove(mesh)
    for mat in list(bpy.data.materials):
        bpy.data.materials.remove(mat)
    for img in list(bpy.data.images):
        bpy.data.images.remove(img)


def _clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)


def _make_pbr_material(
    name: str,
    base_rgb: tuple[float, float, float],
    roughness_mean: float,
    metallic: float = 0.0,
    clearcoat: float = 0.0,
    clearcoat_rough: float = 0.16,
    noise_scale: float = 7.0,
    albedo_var: float = 0.08,
    rough_var: float = 0.07,
    normal_strength: float = 0.14,
    seed: float = 1.0,
    stretch: tuple[float, float] = (1.0, 1.0),
    tex_size: int = 512,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")

    if clearcoat > 0.0:
        bsdf.inputs["Coat Weight"].default_value = float(clearcoat)
        bsdf.inputs["Coat Roughness"].default_value = float(clearcoat_rough)

    w = tex_size
    inv = 1.0 / w
    fbm = mathutils.noise.fractal
    vec_cls = mathutils.Vector
    sx, sy = stretch
    heights = [0.0] * (w * w)
    for y in range(w):
        ny = (y * inv) * noise_scale * sy
        row = y * w
        for x in range(w):
            nx = (x * inv) * noise_scale * sx
            n1 = fbm(vec_cls((nx, ny, seed)), 1.0, 2.0, 3)
            n2 = fbm(vec_cls((nx * 2.4 + 3.1, ny * 2.4 - 1.9, seed + 4.3)), 1.0, 2.0, 2)
            heights[row + x] = 0.7 * n1 + 0.3 * n2

    bc_buf = [1.0] * (w * w * 4)
    mr_buf = [1.0] * (w * w * 4)
    nm_buf = [1.0] * (w * w * 4)
    r0, g0, b0 = base_rgb
    met = _clamp01(metallic)

    for y in range(w):
        ym = (y - 1) % w
        yp = (y + 1) % w
        row = y * w
        row_m = ym * w
        row_p = yp * w
        for x in range(w):
            xm = (x - 1) % w
            xp = (x + 1) % w
            idx = row + x
            h = heights[idx]
            p4 = idx * 4

            delta = h * albedo_var
            bc_buf[p4] = _clamp01(r0 + delta)
            bc_buf[p4 + 1] = _clamp01(g0 + delta * 0.90)
            bc_buf[p4 + 2] = _clamp01(b0 + delta * 0.78)

            mr_buf[p4] = 1.0
            mr_buf[p4 + 1] = _clamp01(roughness_mean - h * rough_var)
            mr_buf[p4 + 2] = met

            dhdx = (heights[row + xp] - heights[row + xm]) * normal_strength
            dhdy = (heights[row_p + x] - heights[row_m + x]) * normal_strength
            nx = -dhdx
            ny = -dhdy
            nz = 1.0
            inv_l = 1.0 / math.sqrt(nx * nx + ny * ny + nz * nz)
            nm_buf[p4] = _clamp01(0.5 + 0.5 * nx * inv_l)
            nm_buf[p4 + 1] = _clamp01(0.5 + 0.5 * ny * inv_l)
            nm_buf[p4 + 2] = _clamp01(0.5 + 0.5 * nz * inv_l)

    def _pack_img(img_name: str, buf: list[float], cs: str):
        im = bpy.data.images.new(img_name, width=w, height=w, alpha=False)
        im.colorspace_settings.name = cs
        im.pixels.foreach_set(buf)
        im.pack()
        return im

    tex_bc = nt.nodes.new("ShaderNodeTexImage")
    tex_bc.image = _pack_img(f"{name}_albedo", bc_buf, "sRGB")
    nt.links.new(tex_bc.outputs["Color"], bsdf.inputs["Base Color"])

    tex_mr = nt.nodes.new("ShaderNodeTexImage")
    tex_mr.image = _pack_img(f"{name}_mr", mr_buf, "Non-Color")
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(tex_mr.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    tex_nm = nt.nodes.new("ShaderNodeTexImage")
    tex_nm.image = _pack_img(f"{name}_norm", nm_buf, "Non-Color")
    nm_node = nt.nodes.new("ShaderNodeNormalMap")
    nt.links.new(tex_nm.outputs["Color"], nm_node.inputs["Color"])
    nt.links.new(nm_node.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def _finalize_bmesh_to_object(name: str, bm: bmesh.types.BMesh, mats: list):
    uv_layer = bm.loops.layers.uv.verify()
    for face in bm.faces:
        for loop in face.loops:
            if loop[uv_layer].uv.length_squared == 0.0:
                co = loop.vert.co
                loop[uv_layer].uv = (0.5 + co.x * 1.1, 0.5 + co.z * 1.1)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for m in mats:
        mesh.materials.append(m)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def _add_tube(
    bm: bmesh.types.BMesh,
    pts: list[tuple[float, float, float]],
    radii: list[tuple[float, float]],
    segs: int = 10,
    mat_idx: int = 0,
    cap_start: bool = True,
    cap_end: bool = True,
):
    uv_layer = bm.loops.layers.uv.verify()
    vecs = [mathutils.Vector(p) for p in pts]
    n = len(vecs)
    rings = []
    prev_u = None
    for i, p in enumerate(vecs):
        if i == 0:
            t = (vecs[1] - vecs[0]).normalized()
        elif i == n - 1:
            t = (vecs[-1] - vecs[-2]).normalized()
        else:
            t = (vecs[i + 1] - vecs[i - 1]).normalized()
        if prev_u is None:
            ref = mathutils.Vector((0.0, 0.0, 1.0)) if abs(t.z) < 0.9 else mathutils.Vector((1.0, 0.0, 0.0))
            u = t.cross(ref).normalized()
        else:
            u = prev_u - t * prev_u.dot(t)
            if u.length < 1e-6:
                ref = mathutils.Vector((0.0, 0.0, 1.0)) if abs(t.z) < 0.9 else mathutils.Vector((1.0, 0.0, 0.0))
                u = t.cross(ref).normalized()
            else:
                u.normalize()
        v = t.cross(u).normalized()
        prev_u = u

        rx, ry = radii[i]
        ring = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            ring.append(bm.verts.new(p + u * (rx * math.cos(a)) + v * (ry * math.sin(a))))
        rings.append(ring)

    for i in range(n - 1):
        r0, r1 = rings[i], rings[i + 1]
        v0 = i / max(1, n - 1)
        v1 = (i + 1) / max(1, n - 1)
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            f.material_index = mat_idx
            f.smooth = True
            f.loops[0][uv_layer].uv = (s / segs, v0)
            f.loops[1][uv_layer].uv = ((s + 1) / segs, v0)
            f.loops[2][uv_layer].uv = ((s + 1) / segs, v1)
            f.loops[3][uv_layer].uv = (s / segs, v1)

    if cap_start:
        c0 = bm.verts.new(vecs[0])
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((c0, rings[0][sn], rings[0][s]))
            f.material_index = mat_idx
            for lp in f.loops:
                lp[uv_layer].uv = (0.5, 0.02)
    if cap_end:
        c1 = bm.verts.new(vecs[-1])
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((c1, rings[-1][s], rings[-1][sn]))
            f.material_index = mat_idx
            for lp in f.loops:
                lp[uv_layer].uv = (0.5, 0.98)


def _add_loft(
    bm: bmesh.types.BMesh,
    rings_pts: list[list[tuple[float, float, float]]],
    mat_idx: int = 0,
    cap_start: bool = True,
    cap_end: bool = True,
):
    uv_layer = bm.loops.layers.uv.verify()
    n = len(rings_pts)
    segs = len(rings_pts[0])
    rings = [[bm.verts.new(p) for p in rp] for rp in rings_pts]

    for i in range(n - 1):
        r0, r1 = rings[i], rings[i + 1]
        v0 = i / max(1, n - 1)
        v1 = (i + 1) / max(1, n - 1)
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            f.material_index = mat_idx
            f.smooth = True
            f.loops[0][uv_layer].uv = (s / segs, v0)
            f.loops[1][uv_layer].uv = ((s + 1) / segs, v0)
            f.loops[2][uv_layer].uv = ((s + 1) / segs, v1)
            f.loops[3][uv_layer].uv = (s / segs, v1)

    if cap_start:
        avg0 = sum((mathutils.Vector(p) for p in rings_pts[0]), mathutils.Vector((0.0, 0.0, 0.0))) / segs
        c0 = bm.verts.new(avg0)
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((c0, rings[0][sn], rings[0][s]))
            f.material_index = mat_idx
            for lp in f.loops:
                lp[uv_layer].uv = (0.5, 0.02)
    if cap_end:
        avg1 = sum((mathutils.Vector(p) for p in rings_pts[-1]), mathutils.Vector((0.0, 0.0, 0.0))) / segs
        c1 = bm.verts.new(avg1)
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((c1, rings[-1][s], rings[-1][sn]))
            f.material_index = mat_idx
            for lp in f.loops:
                lp[uv_layer].uv = (0.5, 0.98)


def _kidney_ring(cx: float, cy: float, cz: float, rx: float, ry: float, segs: int = 16):
    pts = []
    for s in range(segs):
        a = 2.0 * math.pi * s / segs
        ca, sa = math.cos(a), math.sin(a)
        # Posterior kidney indentation (+Y in Blender Z-up)
        indent = 0.18 * math.exp(-((a - 0.5 * math.pi) / 0.55) ** 2)
        indent += 0.18 * math.exp(-((a + 1.5 * math.pi) / 0.55) ** 2)
        px = cx + rx * ca
        py = cy + ry * sa * (1.0 - indent)
        pts.append((px, py, cz))
    return pts


def _rib_curve_pts(rib_idx: int, side: float, spine_pos: tuple[float, float, float]):
    # rib_idx: 0 (Rib 1) .. 11 (Rib 12).
    # Blender Z-up: -Y is anterior, +Y is posterior.
    sx, sy, sz = spine_pos
    t_idx = rib_idx / 11.0

    # Width & anterior reach scale realistically from T1 -> T7 (widest) -> T12 (floating)
    width_profile = [0.21, 0.28, 0.34, 0.39, 0.42, 0.435, 0.44, 0.43, 0.40, 0.36, 0.29, 0.23][rib_idx]
    ant_y = [-0.27, -0.31, -0.33, -0.34, -0.34, -0.33, -0.31, -0.25, -0.18, -0.10, 0.02, 0.11][rib_idx]
    drop = [0.075, 0.095, 0.120, 0.140, 0.158, 0.175, 0.190, 0.185, 0.170, 0.150, 0.115, 0.085][rib_idx]

    # Start anchored inside vertebral body + transverse process
    p0 = (side * 0.032, sy - 0.01, sz)
    p1 = (side * 0.098, sy + 0.055, sz - 0.005)
    p2 = (side * (width_profile * 0.62), sy + 0.085, sz - drop * 0.22)
    p3 = (side * width_profile, (sy + ant_y) * 0.42 + 0.02, sz - drop * 0.55)
    p4 = (side * (width_profile * 0.84), ant_y + 0.095, sz - drop * 0.84)

    if rib_idx <= 9:
        end_x = [0.118, 0.155, 0.185, 0.205, 0.215, 0.225, 0.235, 0.255, 0.265, 0.255][rib_idx]
        p5 = (side * end_x, ant_y, sz - drop)
        ctrl = [p0, p1, p2, p3, p4, p5]
    else:
        # Floating ribs 11 & 12 terminate laterally-anteriorly without costal cartilage
        p5 = (side * (width_profile * 0.90), ant_y, sz - drop)
        ctrl = [p0, p1, p2, p3, p4, p5]

    # Sample smooth polyline via Catmull-Rom interpolation
    samples = 16 if rib_idx < 7 else 14
    pts = []
    m = len(ctrl)
    for k in range(samples):
        u = (k / (samples - 1)) * (m - 1)
        seg = min(m - 2, int(u))
        t = u - seg
        v0 = mathutils.Vector(ctrl[max(0, seg - 1)])
        v1 = mathutils.Vector(ctrl[seg])
        v2 = mathutils.Vector(ctrl[seg + 1])
        v3 = mathutils.Vector(ctrl[min(m - 1, seg + 2)])
        t2 = t * t
        t3 = t2 * t
        pt = 0.5 * (
            (2.0 * v1)
            + (-v0 + v2) * t
            + (2.0 * v0 - 5.0 * v1 + 4.0 * v2 - v3) * t2
            + (-v0 + 3.0 * v1 - 3.0 * v2 + v3) * t3
        )
        pts.append((pt.x, pt.y, pt.z))

    # Flattened oval rib cross-section (thicker vertically along torso axis)
    rx = 0.0085 + 0.0015 * (1.0 - abs(t_idx - 0.5))
    rz = 0.0155 + 0.0025 * (1.0 - abs(t_idx - 0.5))
    radii = []
    for k in range(samples):
        tk = k / (samples - 1)
        taper = 0.65 if (rib_idx >= 10 and tk > 0.8) else 1.0
        radii.append((rx * taper, rz * taper))
    return pts, radii


def build():
    _clear_scene()

    mat_cart = _make_pbr_material(
        "Cartilage_Costal_Hyaline",
        (0.508, 0.547, 0.551),
        roughness_mean=0.311,
        clearcoat=0.45,
        clearcoat_rough=0.16,
        noise_scale=5.5,
        albedo_var=0.05,
        rough_var=0.04,
        normal_strength=0.06,
        seed=1.3,
    )
    mat_disc = _make_pbr_material(
        "Fibrocartilage_Intervertebral",
        (0.405, 0.369, 0.312),
        roughness_mean=0.683,
        noise_scale=8.5,
        albedo_var=0.07,
        rough_var=0.06,
        normal_strength=0.15,
        seed=2.4,
    )
    mat_rib = _make_pbr_material(
        "Bone_Ribs_Cortical",
        (0.739, 0.682, 0.563),
        roughness_mean=0.595,
        noise_scale=7.5,
        albedo_var=0.08,
        rough_var=0.07,
        normal_strength=0.14,
        seed=3.5,
        stretch=(2.0, 1.0),
    )
    mat_stern = _make_pbr_material(
        "Bone_Sternum_Trabecular",
        (0.706, 0.642, 0.521),
        roughness_mean=0.638,
        noise_scale=8.0,
        albedo_var=0.09,
        rough_var=0.07,
        normal_strength=0.16,
        seed=4.6,
    )
    mat_vert = _make_pbr_material(
        "Bone_Vertebrae_Ivory",
        (0.673, 0.614, 0.500),
        roughness_mean=0.655,
        noise_scale=8.0,
        albedo_var=0.09,
        rough_var=0.07,
        normal_strength=0.17,
        seed=5.7,
    )

    # Spine curve T1 (top, i=0) .. T12 (bottom, i=11)
    vertebra_centers = []
    for i in range(12):
        t = i / 11.0  # 0 (T1) .. 1 (T12)
        z = 0.892 - t * 0.785  # 0.892 down to 0.107
        # Kyphotic posterior bow peaking around T6-T7 (+Y_blender is posterior)
        kyph = math.sin(t * math.pi)
        y = 0.115 + 0.110 * kyph
        vertebra_centers.append((0.0, y, z))

    # 1. Thoracic_Spine_T1_T12
    bm_spine = bmesh.new()
    for i, (vx, vy, vz) in enumerate(vertebra_centers):
        t = i / 11.0
        rx = 0.048 + 0.022 * t
        ry = 0.042 + 0.018 * t
        vh = 0.056 + 0.010 * t
        # Vertebral body with slight waisted hourglass contour
        body_rings = [
            _kidney_ring(vx, vy, vz - vh * 0.50, rx * 1.03, ry * 1.03, segs=16),
            _kidney_ring(vx, vy, vz - vh * 0.18, rx * 0.94, ry * 0.94, segs=16),
            _kidney_ring(vx, vy, vz + vh * 0.18, rx * 0.94, ry * 0.94, segs=16),
            _kidney_ring(vx, vy, vz + vh * 0.50, rx * 1.03, ry * 1.03, segs=16),
        ]
        _add_loft(bm_spine, body_rings, mat_idx=0, cap_start=True, cap_end=True)

        # Neural arch / pedicles + laminae ring bridging posteriorly
        arch_pts = [
            (vx - rx * 0.55, vy + ry * 0.35, vz),
            (vx - rx * 0.45, vy + ry + 0.045, vz - 0.005),
            (vx, vy + ry + 0.065, vz - 0.010),
            (vx + rx * 0.45, vy + ry + 0.045, vz - 0.005),
            (vx + rx * 0.55, vy + ry * 0.35, vz),
        ]
        _add_tube(bm_spine, arch_pts, [(0.016, 0.018)] * 5, segs=8, mat_idx=0)

        # Bilateral transverse processes
        for side in (-1.0, 1.0):
            tp_pts = [
                (side * rx * 0.55, vy + ry + 0.032, vz),
                (side * (0.105 + 0.020 * math.sin(t * math.pi)), vy + ry + 0.058, vz + 0.004),
                (side * (0.125 + 0.010 * math.sin(t * math.pi)), vy + ry + 0.068, vz + 0.002),
            ]
            _add_tube(bm_spine, tp_pts, [(0.014, 0.016), (0.012, 0.014), (0.009, 0.011)], segs=8, mat_idx=0)

        # Downward-angled spinous process
        sp_pts = [
            (0.0, vy + ry + 0.052, vz + 0.006),
            (0.0, vy + ry + 0.105, vz - 0.022),
            (0.0, vy + ry + 0.145, vz - 0.052),
        ]
        if i == 0:
            # T1 superior articular facet / prominence up to 0.940
            _add_tube(
                bm_spine,
                [(0.0, vy + ry * 0.4, vz + 0.015), (0.0, vy + ry * 0.6, vz + 0.048)],
                [(0.028, 0.022), (0.020, 0.016)],
                segs=8,
                mat_idx=0,
            )
        _add_tube(bm_spine, sp_pts, [(0.012, 0.018), (0.010, 0.015), (0.006, 0.009)], segs=8, mat_idx=0)
    _finalize_bmesh_to_object("Thoracic_Spine_T1_T12", bm_spine, [mat_vert])

    # 2. Intervertebral_Discs (11 fibrocartilage discs overlapping adjacent vertebral bodies)
    bm_discs = bmesh.new()
    for i in range(11):
        v0 = vertebra_centers[i]
        v1 = vertebra_centers[i + 1]
        dx = 0.5 * (v0[0] + v1[0])
        dy = 0.5 * (v0[1] + v1[1])
        dz = 0.5 * (v0[2] + v1[2])
        t = (i + 0.5) / 11.0
        rx = 0.052 + 0.024 * t
        ry = 0.045 + 0.020 * t
        dh = 0.024
        d_rings = [
            _kidney_ring(dx, dy, dz - dh * 0.5, rx * 0.98, ry * 0.98, segs=16),
            _kidney_ring(dx, dy, dz, rx * 1.04, ry * 1.04, segs=16),
            _kidney_ring(dx, dy, dz + dh * 0.5, rx * 0.98, ry * 0.98, segs=16),
        ]
        _add_loft(bm_discs, d_rings, mat_idx=0, cap_start=True, cap_end=True)
    _finalize_bmesh_to_object("Intervertebral_Discs", bm_discs, [mat_disc])

    # 3. Ribs_True_1_To_7
    bm_true = bmesh.new()
    rib_anterior_ends = []
    for rib_idx in range(7):
        for side in (-1.0, 1.0):
            pts, rads = _rib_curve_pts(rib_idx, side, vertebra_centers[rib_idx])
            _add_tube(bm_true, pts, rads, segs=10, mat_idx=0)
            if side == 1.0:
                rib_anterior_ends.append(pts[-1])
    _finalize_bmesh_to_object("Ribs_True_1_To_7", bm_true, [mat_rib])

    # 4. Ribs_False_Floating_8_To_12
    bm_false = bmesh.new()
    for rib_idx in range(7, 12):
        for side in (-1.0, 1.0):
            pts, rads = _rib_curve_pts(rib_idx, side, vertebra_centers[rib_idx])
            _add_tube(bm_false, pts, rads, segs=10, mat_idx=0)
            if side == 1.0:
                rib_anterior_ends.append(pts[-1])
    _finalize_bmesh_to_object("Ribs_False_Floating_8_To_12", bm_false, [mat_rib])

    # 5. Sternum_Manubrium_Xiphoid (manubrium + sternal body + xiphoid at -Y anterior)
    bm_stern = bmesh.new()
    # Manubrium (top at z=0.845, jugular notch dip in center)
    man_rings = [
        [(-0.044, -0.348, 0.720), (-0.015, -0.372, 0.720), (0.015, -0.372, 0.720), (0.044, -0.348, 0.720), (0.036, -0.322, 0.720), (-0.036, -0.322, 0.720)],
        [(-0.088, -0.332, 0.785), (-0.025, -0.365, 0.785), (0.025, -0.365, 0.785), (0.088, -0.332, 0.785), (0.072, -0.304, 0.785), (-0.072, -0.304, 0.785)],
        [(-0.072, -0.328, 0.838), (-0.018, -0.352, 0.822), (0.018, -0.352, 0.822), (0.072, -0.328, 0.838), (0.056, -0.298, 0.836), (-0.056, -0.298, 0.836)],
    ]
    _add_loft(bm_stern, man_rings, mat_idx=0, cap_start=True, cap_end=True)

    # Sternal body (gladiolus) overlapping manubrium at sternal angle (z=0.725) down to 0.475
    body_z = [0.730, 0.675, 0.615, 0.555, 0.495, 0.468]
    body_w = [0.042, 0.046, 0.048, 0.044, 0.038, 0.028]
    body_rings = []
    for bz, bw in zip(body_z, body_w):
        by = -0.365 - 0.016 * math.sin((bz - 0.468) / 0.26 * math.pi)
        body_rings.append([
            (-bw, by + 0.008, bz),
            (-bw * 0.45, by - 0.012, bz),
            (bw * 0.45, by - 0.012, bz),
            (bw, by + 0.008, bz),
            (bw * 0.75, by + 0.028, bz),
            (-bw * 0.75, by + 0.028, bz),
        ])
    _add_loft(bm_stern, body_rings, mat_idx=0, cap_start=True, cap_end=True)

    # Xiphoid process tapering inferiorly
    xip_pts = [
        (0.0, -0.355, 0.478),
        (0.0, -0.352, 0.430),
        (0.0, -0.346, 0.376),
    ]
    _add_tube(bm_stern, xip_pts, [(0.022, 0.012), (0.016, 0.009), (0.006, 0.005)], segs=10, mat_idx=0)
    _finalize_bmesh_to_object("Sternum_Manubrium_Xiphoid", bm_stern, [mat_stern])

    # 6. Costal_Cartilages_Hyaline (ribs 1-7 to sternum; ribs 8-10 to costal arch grounded at Z=0.0)
    bm_cart = bmesh.new()
    sternal_targets = [
        (0.068, -0.326, 0.802),  # 1st costal notch on manubrium
        (0.042, -0.348, 0.722),  # 2nd at sternal angle
        (0.044, -0.358, 0.658),  # 3rd
        (0.046, -0.362, 0.600),  # 4th
        (0.042, -0.358, 0.545),  # 5th
        (0.036, -0.352, 0.495),  # 6th
        (0.028, -0.348, 0.468),  # 7th at xiphisternal junction
    ]
    # Costal cartilages 1-7
    arch7_pts_right = []
    for idx in range(7):
        rx, ry, rz = rib_anterior_ends[idx]
        tx, ty, tz = sternal_targets[idx]
        for side in (-1.0, 1.0):
            c_pts = [
                (side * (rx + 0.010), ry + 0.015, rz),
                (side * (0.5 * (rx + tx)), 0.5 * (ry + ty) - 0.015, 0.5 * (rz + tz) - 0.032 if idx >= 4 else 0.5 * (rz + tz)),
                (side * (tx - 0.010), ty, tz),
            ]
            if idx == 6:
                # 7th cartilage dips smoothly to form the costal margin arch
                c_pts = [
                    (side * (rx + 0.010), ry + 0.015, rz),
                    (side * 0.175, -0.335, 0.250),
                    (side * 0.110, -0.352, 0.365),
                    (side * (tx - 0.008), ty, tz),
                ]
                if side == 1.0:
                    arch7_pts_right = c_pts
            _add_tube(bm_cart, c_pts, [(0.010, 0.015)] * len(c_pts), segs=10, mat_idx=0)

    # Costal cartilages 8-10 sweeping down to lowest costal margin (grounded at Z=0.0) and up into 7th arch
    margin_join = [
        (0.165, -0.342, 0.275),
        (0.185, -0.330, 0.235),
        (0.215, -0.310, 0.205),
    ]
    for k, idx in enumerate((7, 8, 9)):
        rx, ry, rz = rib_anterior_ends[idx]
        jx, jy, jz = margin_join[k]
        for side in (-1.0, 1.0):
            # Lowest costal arch point dips cleanly to Z=0.0 on the 10th costal margin
            low_z = 0.014 if k == 2 else (0.085 if k == 1 else 0.145)
            c_pts = [
                (side * (rx + 0.010), ry + 0.015, rz),
                (side * (rx * 0.85), ry - 0.065, low_z),
                (side * jx, jy, jz),
            ]
            _add_tube(bm_cart, c_pts, [(0.009, 0.014), (0.010, 0.015), (0.009, 0.013)], segs=10, mat_idx=0)

    # Shift Costal_Cartilages_Hyaline minimally if needed so its min Z is strictly 0.0 (preserving overlap with ribs)
    min_z = min(v.co.z for v in bm_cart.verts)
    if abs(min_z) > 1e-5:
        for v in bm_cart.verts:
            if v.co.z < 0.10:
                v.co.z = max(0.0, v.co.z - min_z)
    _finalize_bmesh_to_object("Costal_Cartilages_Hyaline", bm_cart, [mat_cart])


def _export_gltf(out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        glb_path = Path(tmp) / "part.glb"
        bpy.ops.export_scene.gltf(
            filepath=str(glb_path),
            export_format="GLB",
            export_image_format="JPEG",
            export_jpeg_quality=85,
            export_yup=True,
            export_apply=True,
            export_materials="EXPORT",
            export_normals=True,
            export_texcoords=True,
            export_cameras=False,
            export_lights=False,
            export_animations=False,
            export_skins=False,
            export_morph=False,
        )
        glb_bytes = glb_path.read_bytes()

    magic, version, total_len = struct.unpack_from("<III", glb_bytes, 0)
    if magic != 0x46546C67 or version != 2 or total_len != len(glb_bytes):
        raise ValueError("Invalid GLB container")
    json_len, json_type = struct.unpack_from("<II", glb_bytes, 12)
    if json_type != 0x4E4F534A:
        raise ValueError("Missing GLB JSON chunk")
    doc = json.loads(glb_bytes[20 : 20 + json_len].decode("utf-8"))

    bin_off = 20 + json_len
    bin_data = b""
    if bin_off + 8 <= len(glb_bytes):
        bin_len, bin_type = struct.unpack_from("<II", glb_bytes, bin_off)
        if bin_type != 0x004E4942:
            raise ValueError("Malformed GLB BIN chunk")
        bin_data = glb_bytes[bin_off + 8 : bin_off + 8 + bin_len]

    for key in ("cameras", "lights", "skins", "animations"):
        doc.pop(key, None)

    if doc.get("buffers"):
        exact_len = int(doc["buffers"][0]["byteLength"])
        b64 = base64.b64encode(bin_data[:exact_len]).decode("ascii")
        doc["buffers"][0] = {
            "byteLength": exact_len,
            "uri": f"data:application/octet-stream;base64,{b64}",
        }

    out_path.write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=True) + "\n", encoding="utf-8")


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    out_arg = None
    for idx, arg in enumerate(argv):
        if arg == "--out" and idx + 1 < len(argv):
            out_arg = argv[idx + 1]
    target = Path(out_arg) if out_arg else (Path(__file__).resolve().parent / "part.gltf")
    build()
    _export_gltf(target)
