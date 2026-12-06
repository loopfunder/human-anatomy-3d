"""Procedural Blender 5.3+ generator for Open 3D Human Anatomy Atlas slot o0001:
Human Cranium and Mandible (CC0-1.0).

Run standalone:
  blender -b --factory-startup --python-exit-code 1 -P parts/o0001/build.py -- --out /tmp/o0001.gltf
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
    clearcoat_rough: float = 0.15,
    noise_scale: float = 7.0,
    albedo_var: float = 0.09,
    rough_var: float = 0.08,
    normal_strength: float = 0.14,
    seed: float = 1.0,
    stretch: tuple[float, float] = (1.0, 1.0),
    tex_size: int = 512,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat.use_backface_culling = True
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
            n2 = fbm(vec_cls((nx * 2.3 + 4.1, ny * 2.3 - 2.7, seed + 3.7)), 1.0, 2.0, 2)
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
            bc_buf[p4 + 1] = _clamp01(g0 + delta * 0.92)
            bc_buf[p4 + 2] = _clamp01(b0 + delta * 0.80)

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
    segs: int = 12,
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
            u = (prev_u - t * prev_u.dot(t))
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
            offset = u * (rx * math.cos(a)) + v * (ry * math.sin(a))
            ring.append(bm.verts.new(p + offset))
        rings.append(ring)

    for i in range(n - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        v0 = i / max(1, n - 1)
        v1 = (i + 1) / max(1, n - 1)
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            f.material_index = mat_idx
            f.smooth = True
            u0 = s / segs
            u1 = (s + 1) / segs
            f.loops[0][uv_layer].uv = (u0, v0)
            f.loops[1][uv_layer].uv = (u1, v0)
            f.loops[2][uv_layer].uv = (u1, v1)
            f.loops[3][uv_layer].uv = (u0, v1)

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
        r0 = rings[i]
        r1 = rings[i + 1]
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


def _add_deformed_sphere(
    bm: bmesh.types.BMesh,
    segs: int,
    rings: int,
    deform_fn,
    mat_idx: int = 0,
):
    uv_layer = bm.loops.layers.uv.verify()
    north = bm.verts.new(deform_fn(0.0, 0.0, 1.0))
    south = bm.verts.new(deform_fn(0.0, 0.0, -1.0))

    grid = []
    for r in range(1, rings):
        phi = math.pi * r / rings
        sp = math.sin(phi)
        cp = math.cos(phi)
        row = []
        for s in range(segs):
            th = 2.0 * math.pi * s / segs
            ux = sp * math.cos(th)
            uy = sp * math.sin(th)
            uz = cp
            row.append(bm.verts.new(deform_fn(ux, uy, uz)))
        grid.append(row)

    for s in range(segs):
        sn = (s + 1) % segs
        f = bm.faces.new((north, grid[0][s], grid[0][sn]))
        f.material_index = mat_idx
        f.smooth = True
        f.loops[0][uv_layer].uv = ((s + 0.5) / segs, 1.0)
        f.loops[1][uv_layer].uv = (s / segs, 1.0 - 1.0 / rings)
        f.loops[2][uv_layer].uv = ((s + 1) / segs, 1.0 - 1.0 / rings)

    for r in range(len(grid) - 1):
        r0 = grid[r]
        r1 = grid[r + 1]
        v0 = 1.0 - (r + 1) / rings
        v1 = 1.0 - (r + 2) / rings
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((r0[s], r1[s], r1[sn], r0[sn]))
            f.material_index = mat_idx
            f.smooth = True
            f.loops[0][uv_layer].uv = (s / segs, v0)
            f.loops[1][uv_layer].uv = (s / segs, v1)
            f.loops[2][uv_layer].uv = ((s + 1) / segs, v1)
            f.loops[3][uv_layer].uv = ((s + 1) / segs, v0)

    last = grid[-1]
    v_last = 1.0 / rings
    for s in range(segs):
        sn = (s + 1) % segs
        f = bm.faces.new((south, last[sn], last[s]))
        f.material_index = mat_idx
        f.smooth = True
        f.loops[0][uv_layer].uv = ((s + 0.5) / segs, 0.0)
        f.loops[1][uv_layer].uv = ((s + 1) / segs, v_last)
        f.loops[2][uv_layer].uv = (s / segs, v_last)


def _gauss2(dx: float, dy: float, sx: float, sy: float) -> float:
    return math.exp(-0.5 * ((dx / sx) ** 2 + (dy / sy) ** 2))


def _gauss3(dx: float, dy: float, dz: float, sx: float, sy: float, sz: float) -> float:
    return math.exp(-0.5 * ((dx / sx) ** 2 + (dy / sy) ** 2 + (dz / sz) ** 2))


def _cranium_deform(ux: float, uy: float, uz: float) -> tuple[float, float, float]:
    # Blender Z-up: -Y is anterior (facial), +Y is posterior (occipital), +Z is superior.
    # Base cranial ellipsoid centered around (0, 0.02, 0.59)
    x = ux * 0.305
    y = uy * 0.385 + 0.025
    z = uz * 0.325 + 0.595

    # Parietal bosses & occipital bun
    if uy > 0.0:
        y += 0.048 * (uy ** 1.6)
        z -= 0.045 * (uy ** 1.3) * max(0.0, -uz)
    # Frontal eminence (forehead steepening anteriorly and superiorly)
    if uy < -0.15 and uz > 0.05:
        front = (-uy - 0.15) * max(0.0, uz)
        y -= 0.032 * front
        z += 0.035 * front

    # Temporal fossa narrowing behind orbits
    for side in (-1.0, 1.0):
        t_fossa = _gauss3(x - side * 0.27, y + 0.10, z - 0.56, 0.06, 0.11, 0.11)
        x -= side * 0.038 * t_fossa

    # Facial mass projection anteriorly below brow (uy < -0.2, uz < 0.15)
    face_w = _gauss2(ux, uz + 0.38, 0.72, 0.52) * max(0.0, -uy - 0.1)
    y -= 0.165 * face_w
    z -= 0.145 * max(0.0, -uz - 0.12) * max(0.0, -uy)

    # Supraorbital brow ridge
    for side in (-1.0, 1.0):
        brow = _gauss3(x - side * 0.105, y + 0.29, z - 0.57, 0.09, 0.09, 0.045)
        y -= 0.042 * brow

    # Malar (cheekbone) prominence
    for side in (-1.0, 1.0):
        malar = _gauss3(x - side * 0.185, y + 0.24, z - 0.43, 0.08, 0.09, 0.065)
        x += side * 0.042 * malar
        y -= 0.035 * malar

    # Orbital socket recesses (anteriorly around x=+-0.115, z=0.49)
    for side in (-1.0, 1.0):
        orb = _gauss2(x - side * 0.112, z - 0.490, 0.062, 0.052) * max(0.0, -uy - 0.35)
        y += 0.125 * orb

    # Nasal bone bridge + piriform nasal recess below bridge
    if uy < -0.3:
        n_bridge = _gauss2(x, z - 0.505, 0.032, 0.045) * max(0.0, -uy - 0.45)
        y -= 0.055 * n_bridge
        n_cave = _gauss2(x, z - 0.385, 0.042, 0.058) * max(0.0, -uy - 0.45)
        y += 0.125 * n_cave

    # Maxillary alveolar arch tapering into upper dental arcade around z=0.22..0.32
    if uz < -0.40 and uy < -0.05:
        max_arch = _gauss2(x, y + 0.28, 0.20, 0.16)
        z = min(z, 0.220 + 0.08 * (1.0 - max_arch))
        # Narrow chinward / palatal arch
        x *= 0.88 + 0.12 * _gauss2(x, y + 0.28, 0.18, 0.14)

    # Mastoid processes behind ear region
    for side in (-1.0, 1.0):
        mast = _gauss3(x - side * 0.20, y - 0.02, z - 0.31, 0.045, 0.055, 0.06)
        z -= 0.065 * mast
        x += side * 0.022 * mast

    # Cranial sutures (coronal, sagittal, lambdoid micro-grooves)
    coronal = math.exp(-((y + 0.03 - 0.08 * max(0.0, 0.85 - z)) / 0.012) ** 2) * max(0.0, z - 0.52)
    sagittal = math.exp(-(x / 0.011) ** 2) * max(0.0, z - 0.65) * (1.0 if y > -0.14 else 0.0)
    lambdoid = math.exp(-((y - 0.22 - abs(x) * 0.45) / 0.013) ** 2) * max(0.0, z - 0.42)
    suture_dip = 0.005 * (coronal + sagittal + lambdoid)
    r_len = math.sqrt(x * x + y * y + (z - 0.58) ** 2) + 1e-6
    x -= suture_dip * (x / r_len)
    y -= suture_dip * (y / r_len)
    z -= suture_dip * ((z - 0.58) / r_len)

    # Clamp overall cranial dimensions to target bounds
    z = max(0.215, min(0.920, z))
    y = max(-0.4325, min(0.4325, y))
    x = max(-0.328, min(0.328, x))
    return (x, y, z)


def _tooth_crown(bm: bmesh.types.BMesh, center: tuple[float, float, float], yaw: float, w: float, d: float, h: float, upper: bool, mat_idx: int):
    cx, cy, cz = center
    ca, sa = math.cos(yaw), math.sin(yaw)
    segs = 10
    rings_pts = []
    # Root embedded into bone -> neck -> crown bulge -> occlusal surface
    levels = [
        (-h * 0.65, 0.62, 0.62),
        (-h * 0.15, 0.88, 0.88),
        (h * 0.22, 1.00, 0.98),
        (h * 0.55, 0.90, 0.86),
        (h * 0.72, 0.58, 0.52),
    ]
    sign_z = -1.0 if upper else 1.0
    for dz_raw, sw, sd in levels:
        dz = dz_raw * sign_z
        ring = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            lx = (w * 0.5 * sw) * math.cos(a)
            ly = (d * 0.5 * sd) * math.sin(a)
            # Slight labial/buccal flattening + cusp indentation on occlusal tip
            if abs(dz_raw) > h * 0.5 and abs(math.sin(a)) < 0.4:
                dz_adj = dz - sign_z * h * 0.08
            else:
                dz_adj = dz
            wx = cx + lx * ca - ly * sa
            wy = cy + lx * sa + ly * ca
            wz = cz + dz_adj
            ring.append((wx, wy, wz))
        rings_pts.append(ring)
    _add_loft(bm, rings_pts, mat_idx=mat_idx, cap_start=True, cap_end=True)


def build():
    _clear_scene()

    mat_cranium = _make_pbr_material(
        "Bone_Cranial_Ivory",
        (0.735, 0.679, 0.566),
        roughness_mean=0.615,
        noise_scale=7.5,
        albedo_var=0.09,
        rough_var=0.07,
        normal_strength=0.16,
        seed=1.1,
    )
    mat_mandible = _make_pbr_material(
        "Bone_Mandible_Cortical",
        (0.695, 0.630, 0.510),
        roughness_mean=0.603,
        noise_scale=8.0,
        albedo_var=0.09,
        rough_var=0.07,
        normal_strength=0.15,
        seed=2.3,
    )
    mat_tooth = _make_pbr_material(
        "Tooth_Enamel_Dentin",
        (0.801, 0.760, 0.657),
        roughness_mean=0.194,
        clearcoat=0.60,
        clearcoat_rough=0.12,
        noise_scale=5.0,
        albedo_var=0.05,
        rough_var=0.04,
        normal_strength=0.06,
        seed=3.5,
        stretch=(1.0, 2.2),
    )
    mat_recess = _make_pbr_material(
        "Bone_Orbital_Nasal_Recess",
        (0.173, 0.139, 0.107),
        roughness_mean=0.865,
        noise_scale=9.0,
        albedo_var=0.05,
        rough_var=0.06,
        normal_strength=0.18,
        seed=4.7,
    )
    mat_cart = _make_pbr_material(
        "Fibrocartilage_TMJ_Septum",
        (0.572, 0.514, 0.417),
        roughness_mean=0.536,
        noise_scale=6.0,
        albedo_var=0.06,
        rough_var=0.05,
        normal_strength=0.09,
        seed=5.9,
    )

    # 1. Cranium_Osteology (neurocranium + facial skeleton + zygomatic arches)
    bm_cran = bmesh.new()
    _add_deformed_sphere(bm_cran, segs=64, rings=42, deform_fn=_cranium_deform, mat_idx=0)
    for side in (-1.0, 1.0):
        # Zygomatic arch bridging malar bone anteriorly to temporal root posteriorly (pierces shell cleanly)
        z_pts = [
            (side * 0.165, -0.235, 0.428),
            (side * 0.225, -0.220, 0.430),
            (side * 0.285, -0.170, 0.432),
            (side * 0.326, -0.095, 0.436),
            (side * 0.312, -0.015, 0.442),
            (side * 0.245, 0.035, 0.445),
            (side * 0.175, 0.055, 0.446),
        ]
        z_rad = [(0.022, 0.028), (0.018, 0.024), (0.014, 0.022), (0.012, 0.020), (0.013, 0.021), (0.018, 0.025), (0.022, 0.026)]
        _add_tube(bm_cran, z_pts, z_rad, segs=12, mat_idx=0)
    _finalize_bmesh_to_object("Cranium_Osteology", bm_cran, [mat_cranium])

    # 2. Mandible_Bone (U-shaped body grounded at Y_gltf=0.0 + ascending rami + condyles)
    bm_mand = bmesh.new()
    mand_steps = 28
    mand_segs = 14
    mand_pts = []
    mand_radii = []
    for i in range(mand_steps + 1):
        t = (i / mand_steps) * 2.0 - 1.0  # -1 (left condyle) .. 0 (chin) .. +1 (right condyle)
        at = abs(t)
        side = -1.0 if t < 0.0 else 1.0
        if at <= 0.58:
            # Mandibular body parabolic arch (chin at y=-0.417, z_min=0.0)
            u = at / 0.58
            ang = u * 1.18
            cx = side * 0.205 * math.sin(ang)
            cy = -0.405 + 0.310 * (1.0 - math.cos(ang))
            cz = 0.038 + 0.060 * (u ** 1.5)
            rx, rz = 0.022 + 0.005 * (1.0 - u), 0.038 + 0.010 * (1.0 - u)
            if at < 0.15:
                cy -= 0.012 * (1.0 - at / 0.15)
                cz = 0.036
        else:
            # Ascending ramus curving continuously from mandibular angle to condylar process in TMJ fossa
            u = (at - 0.58) / 0.42
            cx0 = 0.205 * math.sin(1.18)
            cy0 = -0.405 + 0.310 * (1.0 - math.cos(1.18))
            cx = side * (cx0 + (0.242 - cx0) * u)
            cy = cy0 + (0.047 - cy0) * (1.45 * u - 0.45 * u * u)
            cz = 0.098 + 0.318 * (0.45 * u + 0.55 * u * u)
            rx = 0.022 * (1.0 - 0.32 * u)
            rz = 0.044 * (1.0 - 0.50 * u)
        mand_pts.append(mathutils.Vector((cx, cy, cz)))
        mand_radii.append((rx, rz))

    # Build continuous parallel-transport cross-section frames outward from chin (mid)
    n_pts = len(mand_pts)
    mid = n_pts // 2
    tangents = []
    for i in range(n_pts):
        if i == 0:
            t_vec = (mand_pts[1] - mand_pts[0]).normalized()
        elif i == n_pts - 1:
            t_vec = (mand_pts[-1] - mand_pts[-2]).normalized()
        else:
            t_vec = (mand_pts[i + 1] - mand_pts[i - 1]).normalized()
        tangents.append(t_vec)

    frames_u = [None] * n_pts
    frames_v = [None] * n_pts
    t_mid = tangents[mid]
    u_mid = mathutils.Vector((0.0, 1.0, 0.0))
    u_mid = (u_mid - t_mid * u_mid.dot(t_mid)).normalized()
    v_mid = t_mid.cross(u_mid).normalized()
    frames_u[mid] = u_mid
    frames_v[mid] = v_mid

    for i in range(mid + 1, n_pts):
        t_cur = tangents[i]
        u_prev = frames_u[i - 1]
        u_cur = (u_prev - t_cur * u_prev.dot(t_cur)).normalized()
        frames_u[i] = u_cur
        frames_v[i] = t_cur.cross(u_cur).normalized()

    for i in range(mid - 1, -1, -1):
        t_cur = tangents[i]
        u_next = frames_u[i + 1]
        u_cur = (u_next - t_cur * u_next.dot(t_cur)).normalized()
        frames_u[i] = u_cur
        frames_v[i] = t_cur.cross(u_cur).normalized()

    mand_rings = []
    for i in range(n_pts):
        c_vec = mand_pts[i]
        u_vec = frames_u[i]
        v_vec = frames_v[i]
        rx, rz = mand_radii[i]
        ring = []
        for s in range(mand_segs):
            a = 2.0 * math.pi * s / mand_segs
            pt = c_vec + u_vec * (rx * math.cos(a)) + v_vec * (rz * math.sin(a))
            if pt.z < 0.0:
                pt.z = 0.0
            ring.append((pt.x, pt.y, pt.z))
        mand_rings.append(ring)
    _add_loft(bm_mand, mand_rings, mat_idx=0, cap_start=True, cap_end=True)

    # Bilateral coronoid processes projecting upward into zygomatic arch space
    for side in (-1.0, 1.0):
        cor_pts = [
            (side * 0.205, -0.075, 0.215),
            (side * 0.215, -0.098, 0.315),
            (side * 0.218, -0.110, 0.388),
        ]
        _add_tube(bm_mand, cor_pts, [(0.018, 0.028), (0.013, 0.019), (0.006, 0.009)], segs=10, mat_idx=0)
    # Ensure exact Z=0.0 contact at mental protuberance
    min_z = min(v.co.z for v in bm_mand.verts)
    if min_z > 0.0:
        for v in bm_mand.verts:
            if v.co.z < 0.05:
                v.co.z = max(0.0, v.co.z - min_z)
    _finalize_bmesh_to_object("Mandible_Bone", bm_mand, [mat_mandible])

    # 3. Mandibular_Dentition (14 lower teeth seated deeply in mandible)
    bm_mteeth = bmesh.new()
    for i in range(14):
        s_norm = (i - 6.5) / 6.5  # -1..+1
        ang = s_norm * 1.18
        tx = 0.185 * math.sin(ang)
        ty = -0.398 + 0.275 * (1.0 - math.cos(ang))
        tz = 0.105 + 0.038 * abs(s_norm)
        is_molar = abs(s_norm) > 0.52
        w = 0.030 if is_molar else 0.022
        d = 0.028 if is_molar else 0.020
        h = 0.092
        _tooth_crown(bm_mteeth, (tx, ty, tz), -ang, w, d, h, upper=False, mat_idx=0)
    _finalize_bmesh_to_object("Mandibular_Dentition", bm_mteeth, [mat_tooth])

    # 4. Maxillary_Dentition (14 upper teeth seated deeply in cranium maxilla)
    bm_uteeth = bmesh.new()
    for i in range(14):
        s_norm = (i - 6.5) / 6.5
        ang = s_norm * 1.18
        tx = 0.192 * math.sin(ang)
        ty = -0.402 + 0.280 * (1.0 - math.cos(ang))
        tz = 0.245 + 0.032 * abs(s_norm)
        is_molar = abs(s_norm) > 0.52
        w = 0.032 if is_molar else 0.024
        d = 0.030 if is_molar else 0.021
        h = 0.130
        _tooth_crown(bm_uteeth, (tx, ty, tz), -ang, w, d, h, upper=True, mat_idx=0)
    _finalize_bmesh_to_object("Maxillary_Dentition", bm_uteeth, [mat_tooth])

    # 5. Nasal_Septum_Conchae (multi-material: recess bone conchae + fibrocartilage septum)
    bm_nasal = bmesh.new()
    # Midline septum anchored into Cranium_Osteology palate floor (z=0.22) and nasal bridge (y=-0.42)
    sep_pts = [
        (0.0, -0.150, 0.235),
        (0.0, -0.245, 0.360),
        (0.0, -0.350, 0.390),
        (0.0, -0.425, 0.405),
    ]
    _add_tube(bm_nasal, sep_pts, [(0.012, 0.085), (0.010, 0.095), (0.008, 0.085), (0.006, 0.055)], segs=10, mat_idx=1)
    # Bilateral inferior & middle nasal conchae scrolls rooted at septum (x=0) & lateral nasal wall
    for side in (-1.0, 1.0):
        for cz, rad in ((0.355, 0.018), (0.415, 0.016)):
            c_pts = [
                (0.0, -0.240, cz),
                (side * 0.045, -0.280, cz + 0.005),
                (side * 0.060, -0.365, cz - 0.004),
            ]
            _add_tube(bm_nasal, c_pts, [(rad * 0.9, rad * 0.8), (rad, rad * 0.8), (rad * 0.7, rad * 0.6)], segs=10, mat_idx=0)
    _finalize_bmesh_to_object("Nasal_Septum_Conchae", bm_nasal, [mat_recess, mat_cart])

    # 6. Orbital_Deep_Sockets (paired conical orbital chambers piercing Cranium_Osteology orbital wall)
    bm_orb = bmesh.new()
    for side in (-1.0, 1.0):
        o_pts = [
            (side * 0.092, -0.180, 0.470),
            (side * 0.106, -0.310, 0.480),
            (side * 0.115, -0.428, 0.488),
        ]
        _add_tube(bm_orb, o_pts, [(0.024, 0.022), (0.048, 0.044), (0.058, 0.052)], segs=16, mat_idx=0)
    _finalize_bmesh_to_object("Orbital_Deep_Sockets", bm_orb, [mat_recess])

    # 7. TMJ_Articular_Cartilage (paired fibrocartilage discs bridging condyles & temporal fossa)
    bm_tmj = bmesh.new()
    for side in (-1.0, 1.0):
        d_pts = [
            (side * 0.175, 0.020, 0.422),
            (side * 0.225, 0.038, 0.425),
            (side * 0.265, 0.055, 0.422),
        ]
        _add_tube(bm_tmj, d_pts, [(0.022, 0.024), (0.028, 0.026), (0.018, 0.018)], segs=12, mat_idx=0)
    _finalize_bmesh_to_object("TMJ_Articular_Cartilage", bm_tmj, [mat_cart])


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
