"""Procedural Blender 5.3+ generator for Open 3D Human Anatomy Atlas slot o0002:
Four-Chambered Human Heart (CC0-1.0).

Run standalone:
  blender -b --factory-startup --python-exit-code 1 -P parts/o0002/build.py -- --out /tmp/o0002.gltf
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
    clearcoat_rough: float = 0.22,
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
            n2 = fbm(vec_cls((nx * 2.5 - 1.7, ny * 2.5 + 3.2, seed + 5.1)), 1.0, 2.0, 2)
            heights[row + x] = 0.68 * n1 + 0.32 * n2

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
            bc_buf[p4 + 1] = _clamp01(g0 + delta * 0.72)
            bc_buf[p4 + 2] = _clamp01(b0 + delta * 0.65)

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


def _frames_along(pts: list[tuple[float, float, float]]):
    vecs = [mathutils.Vector(p) for p in pts]
    n = len(vecs)
    frames = []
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
        frames.append((p, t, u, v))
    return frames


def _add_tube(
    bm: bmesh.types.BMesh,
    pts: list[tuple[float, float, float]],
    radii: list[float],
    segs: int = 12,
    mat_idx: int = 0,
    cap_start: bool = True,
    cap_end: bool = True,
):
    uv_layer = bm.loops.layers.uv.verify()
    frames = _frames_along(pts)
    n = len(frames)
    rings = []
    for i, (p, _t, u, v) in enumerate(frames):
        rad = radii[i]
        ring = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            ring.append(bm.verts.new(p + (u * math.cos(a) + v * math.sin(a)) * rad))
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
        c0 = bm.verts.new(frames[0][0])
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((c0, rings[0][sn], rings[0][s]))
            f.material_index = mat_idx
            for lp in f.loops:
                lp[uv_layer].uv = (0.5, 0.02)
    if cap_end:
        c1 = bm.verts.new(frames[-1][0])
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((c1, rings[-1][s], rings[-1][sn]))
            f.material_index = mat_idx
            for lp in f.loops:
                lp[uv_layer].uv = (0.5, 0.98)


def _add_hollow_vessel(
    bm: bmesh.types.BMesh,
    pts: list[tuple[float, float, float]],
    outer_radii: list[float],
    wall_ratio: float = 0.22,
    segs: int = 18,
    mat_idx: int = 0,
    open_end: bool = True,
):
    uv_layer = bm.loops.layers.uv.verify()
    frames = _frames_along(pts)
    n = len(frames)
    outer_rings = []
    inner_rings = []

    for i, (p, _t, u, v) in enumerate(frames):
        ro = outer_radii[i]
        ri = ro * (1.0 - wall_ratio)
        ro_ring = []
        ri_ring = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            dir_v = u * math.cos(a) + v * math.sin(a)
            ro_ring.append(bm.verts.new(p + dir_v * ro))
            ri_ring.append(bm.verts.new(p + dir_v * ri))
        outer_rings.append(ro_ring)
        inner_rings.append(ri_ring)

    for i in range(n - 1):
        v0 = i / max(1, n - 1)
        v1 = (i + 1) / max(1, n - 1)
        for s in range(segs):
            sn = (s + 1) % segs
            fo = bm.faces.new((outer_rings[i][s], outer_rings[i][sn], outer_rings[i + 1][sn], outer_rings[i + 1][s]))
            fo.material_index = mat_idx
            fo.smooth = True
            fo.loops[0][uv_layer].uv = (s / segs, v0)
            fo.loops[1][uv_layer].uv = ((s + 1) / segs, v0)
            fo.loops[2][uv_layer].uv = ((s + 1) / segs, v1)
            fo.loops[3][uv_layer].uv = (s / segs, v1)

            if open_end:
                fi = bm.faces.new((inner_rings[i][sn], inner_rings[i][s], inner_rings[i + 1][s], inner_rings[i + 1][sn]))
                fi.material_index = mat_idx
                fi.smooth = True
                fi.loops[0][uv_layer].uv = ((s + 1) / segs, v0)
                fi.loops[1][uv_layer].uv = (s / segs, v0)
                fi.loops[2][uv_layer].uv = (s / segs, v1)
                fi.loops[3][uv_layer].uv = ((s + 1) / segs, v1)

    if open_end:
        # Cap start inside base (closed) and bevel-rim the open distal end
        c0 = bm.verts.new(frames[0][0])
        for s in range(segs):
            sn = (s + 1) % segs
            f0 = bm.faces.new((c0, outer_rings[0][sn], outer_rings[0][s]))
            f0.material_index = mat_idx
            for lp in f0.loops:
                lp[uv_layer].uv = (0.5, 0.02)

            fr = bm.faces.new((outer_rings[-1][s], outer_rings[-1][sn], inner_rings[-1][sn], inner_rings[-1][s]))
            fr.material_index = mat_idx
            fr.smooth = True
            for lp in fr.loops:
                lp[uv_layer].uv = (s / segs, 0.98)

        c_in = bm.verts.new(frames[1][0])
        for s in range(segs):
            sn = (s + 1) % segs
            f_in = bm.faces.new((c_in, inner_rings[0][s], inner_rings[0][sn]))
            f_in.material_index = mat_idx
            for lp in f_in.loops:
                lp[uv_layer].uv = (0.5, 0.1)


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
        sp, cp = math.sin(phi), math.cos(phi)
        row = []
        for s in range(segs):
            th = 2.0 * math.pi * s / segs
            row.append(bm.verts.new(deform_fn(sp * math.cos(th), sp * math.sin(th), cp)))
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
        r0, r1 = grid[r], grid[r + 1]
        v0, v1 = 1.0 - (r + 1) / rings, 1.0 - (r + 2) / rings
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


def _gauss3(dx: float, dy: float, dz: float, sx: float, sy: float, sz: float) -> float:
    return math.exp(-0.5 * ((dx / sx) ** 2 + (dy / sy) ** 2 + (dz / sz) ** 2))


def _myocardium_deform(ux: float, uy: float, uz: float) -> tuple[float, float, float]:
    # Blender Z-up: -Y is anterior, +Y is posterior, +X is anatomical left, -X is anatomical right.
    # Oblique conical ventricular body with apex pointing inferior-left-anteriorly at z=0.0.
    t_z = (uz + 1.0) * 0.5  # 0 (apex) .. 1 (base)
    taper = 0.25 + 0.75 * (t_z ** 0.58)
    x = ux * 0.285 * taper + (1.0 - t_z) * 0.145 - 0.020
    y = uy * 0.255 * taper - (1.0 - t_z) * 0.085 - 0.015
    z = t_z * 0.560

    # Left ventricular wall fullness (+X, +Y/posterior)
    lv = _gauss3(x - 0.12, y - 0.02, z - 0.28, 0.14, 0.16, 0.18)
    x += 0.045 * lv
    y += 0.025 * lv

    # Right ventricular anterior bulge (-X, -Y)
    rv = _gauss3(x + 0.12, y + 0.12, z - 0.28, 0.13, 0.14, 0.17)
    x -= 0.042 * rv
    y -= 0.040 * rv

    # Anterior & posterior interventricular sulci (grooves separating RV & LV)
    ant_sulcus = math.exp(-((x - 0.03 + 0.16 * (0.45 - z)) / 0.036) ** 2) * (1.0 if y < -0.02 and 0.06 < z < 0.48 else 0.0)
    post_sulcus = math.exp(-((x - 0.01) / 0.038) ** 2) * (1.0 if y > 0.04 and 0.08 < z < 0.46 else 0.0)
    groove = 0.024 * (ant_sulcus + post_sulcus)
    y += groove * (1.0 if y < 0.0 else -1.0)

    # Coronary / atrioventricular sulcus pinch around z=0.38..0.44
    av_pinch = math.exp(-((z - 0.405) / 0.038) ** 2) * 0.024
    x *= 1.0 - av_pinch
    y *= 1.0 - av_pinch

    # Right atrium bulge (-X, slightly posterior) & left atrium bulge (+X, posterior)
    ra = _gauss3(x + 0.19, y - 0.02, z - 0.48, 0.12, 0.12, 0.11)
    la = _gauss3(x - 0.15, y - 0.12, z - 0.50, 0.12, 0.11, 0.10)
    x -= 0.055 * ra
    z += 0.045 * ra
    x += 0.045 * la
    y += 0.055 * la
    z += 0.040 * la

    # Ground apex cleanly at z=0.0
    z = max(0.0, min(0.606, z))
    x = max(-0.340, min(0.318, x))
    y = max(-0.288, min(0.278, y))
    return (x, y, z)


def build():
    _clear_scene()

    mat_aorta = _make_pbr_material(
        "Artery_Aorta_Coronary",
        (0.559, 0.176, 0.144),
        roughness_mean=0.382,
        clearcoat=0.35,
        clearcoat_rough=0.22,
        noise_scale=6.5,
        albedo_var=0.07,
        rough_var=0.06,
        normal_strength=0.11,
        seed=2.1,
    )
    mat_vein = _make_pbr_material(
        "Vein_VenaCava_Cardiac",
        (0.206, 0.241, 0.392),
        roughness_mean=0.446,
        noise_scale=6.5,
        albedo_var=0.06,
        rough_var=0.06,
        normal_strength=0.11,
        seed=3.3,
    )
    mat_adipose = _make_pbr_material(
        "Epicardial_Adipose",
        (0.614, 0.491, 0.267),
        roughness_mean=0.444,
        noise_scale=9.0,
        albedo_var=0.09,
        rough_var=0.08,
        normal_strength=0.18,
        seed=4.5,
    )
    mat_myo = _make_pbr_material(
        "Myocardium_Tissue",
        (0.459, 0.139, 0.132),
        roughness_mean=0.420,
        clearcoat=0.45,
        clearcoat_rough=0.22,
        noise_scale=8.0,
        albedo_var=0.08,
        rough_var=0.07,
        normal_strength=0.16,
        seed=5.7,
        stretch=(1.0, 2.4),
    )
    mat_pulm = _make_pbr_material(
        "Pulmonary_Trunk_Vessel",
        (0.363, 0.236, 0.328),
        roughness_mean=0.427,
        noise_scale=6.5,
        albedo_var=0.06,
        rough_var=0.06,
        normal_strength=0.11,
        seed=6.9,
    )

    # 1. Myocardium_Chambers (grounded at Z=0.0)
    bm_myo = bmesh.new()
    _add_deformed_sphere(bm_myo, segs=64, rings=42, deform_fn=_myocardium_deform, mat_idx=0)
    # Right & left auricular appendages hugging superior-anterior base
    _add_tube(
        bm_myo,
        [(-0.18, -0.02, 0.48), (-0.16, -0.11, 0.52), (-0.10, -0.15, 0.50)],
        [0.062, 0.056, 0.036],
        segs=12,
        mat_idx=0,
    )
    _add_tube(
        bm_myo,
        [(0.15, 0.04, 0.50), (0.18, -0.06, 0.53), (0.14, -0.14, 0.50)],
        [0.055, 0.050, 0.032],
        segs=12,
        mat_idx=0,
    )
    min_z = min(v.co.z for v in bm_myo.verts)
    if min_z != 0.0:
        for v in bm_myo.verts:
            v.co.z -= min_z
    _finalize_bmesh_to_object("Myocardium_Chambers", bm_myo, [mat_myo])

    # 2. Aorta_Arch_Trunks (ascending aorta -> arch peaking at z=0.920 -> descending aorta + 3 trunks)
    bm_aorta = bmesh.new()
    aorta_pts = [
        (0.015, -0.020, 0.420),
        (-0.025, -0.045, 0.540),
        (-0.045, -0.040, 0.670),
        (-0.015, 0.005, 0.785),
        (0.045, 0.075, 0.825),
        (0.105, 0.165, 0.775),
        (0.130, 0.225, 0.650),
        (0.125, 0.235, 0.480),
        (0.115, 0.220, 0.215),
    ]
    aorta_rad = [0.068, 0.072, 0.070, 0.068, 0.066, 0.062, 0.056, 0.052, 0.048]
    _add_hollow_vessel(bm_aorta, aorta_pts, aorta_rad, wall_ratio=0.22, segs=20, mat_idx=0, open_end=True)

    # Three superior arch trunks (brachiocephalic, left common carotid, left subclavian)
    _add_hollow_vessel(
        bm_aorta,
        [(-0.020, -0.015, 0.765), (-0.055, -0.025, 0.845), (-0.082, -0.035, 0.905)],
        [0.030, 0.028, 0.026],
        wall_ratio=0.24,
        segs=14,
        mat_idx=0,
    )
    _add_hollow_vessel(
        bm_aorta,
        [(0.022, 0.040, 0.810), (0.018, 0.045, 0.870), (0.014, 0.052, 0.908)],
        [0.022, 0.020, 0.019],
        wall_ratio=0.25,
        segs=14,
        mat_idx=0,
    )
    _add_hollow_vessel(
        bm_aorta,
        [(0.068, 0.105, 0.805), (0.085, 0.125, 0.865), (0.102, 0.145, 0.900)],
        [0.023, 0.021, 0.020],
        wall_ratio=0.25,
        segs=14,
        mat_idx=0,
    )
    _finalize_bmesh_to_object("Aorta_Arch_Trunks", bm_aorta, [mat_aorta])

    # 3. Vena_Cava_Pulmonary_Veins (SVC + IVC into right atrium, 4 pulmonary veins into left atrium)
    bm_vc = bmesh.new()
    # Superior vena cava
    _add_hollow_vessel(
        bm_vc,
        [(-0.165, 0.015, 0.445), (-0.178, 0.010, 0.590), (-0.185, 0.000, 0.735), (-0.188, -0.012, 0.845)],
        [0.056, 0.054, 0.052, 0.050],
        wall_ratio=0.20,
        segs=18,
        mat_idx=0,
    )
    # Inferior vena cava (descending from posterior-inferior right atrium)
    _add_hollow_vessel(
        bm_vc,
        [(-0.155, 0.055, 0.365), (-0.168, 0.078, 0.230), (-0.172, 0.095, 0.085)],
        [0.058, 0.056, 0.054],
        wall_ratio=0.20,
        segs=18,
        mat_idx=0,
    )
    # 4 pulmonary veins entering posterior left atrium
    pv_specs = [
        ([(0.125, 0.105, 0.535), (0.215, 0.125, 0.565), (0.315, 0.135, 0.585)], [0.026, 0.024, 0.023]),
        ([(0.125, 0.110, 0.460), (0.215, 0.135, 0.455), (0.305, 0.150, 0.445)], [0.025, 0.023, 0.022]),
        ([(0.065, 0.120, 0.535), (-0.015, 0.155, 0.555), (-0.095, 0.175, 0.565)], [0.025, 0.023, 0.022]),
        ([(0.065, 0.120, 0.460), (-0.015, 0.160, 0.455), (-0.090, 0.180, 0.445)], [0.024, 0.022, 0.021]),
    ]
    for pts, rads in pv_specs:
        _add_hollow_vessel(bm_vc, pts, rads, wall_ratio=0.22, segs=14, mat_idx=0)
    _finalize_bmesh_to_object("Vena_Cava_Pulmonary_Veins", bm_vc, [mat_vein])

    # 4. Pulmonary_Trunk_Arteries (anterior outflow from RV bifurcating into L/R pulmonary arteries)
    bm_pulm = bmesh.new()
    _add_hollow_vessel(
        bm_pulm,
        [(-0.045, -0.145, 0.385), (0.010, -0.125, 0.495), (0.055, -0.070, 0.595), (0.070, -0.010, 0.655)],
        [0.056, 0.054, 0.052, 0.050],
        wall_ratio=0.20,
        segs=18,
        mat_idx=0,
        open_end=False,
    )
    # Left pulmonary artery
    _add_hollow_vessel(
        bm_pulm,
        [(0.065, -0.015, 0.648), (0.145, 0.020, 0.660), (0.255, 0.065, 0.652)],
        [0.042, 0.038, 0.035],
        wall_ratio=0.22,
        segs=16,
        mat_idx=0,
    )
    # Right pulmonary artery passing posteriorly under aortic arch
    _add_hollow_vessel(
        bm_pulm,
        [(0.055, -0.010, 0.645), (-0.065, 0.035, 0.635), (-0.215, 0.075, 0.620)],
        [0.042, 0.038, 0.035],
        wall_ratio=0.22,
        segs=16,
        mat_idx=0,
    )
    _finalize_bmesh_to_object("Pulmonary_Trunk_Arteries", bm_pulm, [mat_pulm])

    # 5. Coronary_Arteries_Tree (LAD + diagonals + circumflex + RCA embedded on myocardium)
    bm_ca = bmesh.new()
    lad_pts = [
        (0.025, -0.085, 0.415),
        (0.055, -0.175, 0.365),
        (0.065, -0.225, 0.280),
        (0.082, -0.232, 0.190),
        (0.105, -0.205, 0.105),
        (0.122, -0.155, 0.042),
    ]
    _add_tube(bm_ca, lad_pts, [0.014, 0.013, 0.011, 0.009, 0.007, 0.005], segs=10, mat_idx=0)
    # Diagonal branches of LAD
    _add_tube(
        bm_ca,
        [(0.065, -0.220, 0.290), (0.145, -0.200, 0.240), (0.210, -0.145, 0.175)],
        [0.009, 0.007, 0.004],
        segs=8,
        mat_idx=0,
    )
    _add_tube(
        bm_ca,
        [(0.080, -0.225, 0.200), (0.160, -0.185, 0.145), (0.220, -0.115, 0.095)],
        [0.008, 0.006, 0.004],
        segs=8,
        mat_idx=0,
    )
    # Circumflex artery curving posteriorly around left AV groove
    _add_tube(
        bm_ca,
        [(0.045, -0.155, 0.385), (0.165, -0.145, 0.382), (0.245, -0.025, 0.365), (0.220, 0.115, 0.340), (0.140, 0.170, 0.310)],
        [0.012, 0.011, 0.009, 0.007, 0.005],
        segs=10,
        mat_idx=0,
    )
    # Right coronary artery (RCA) in right AV groove
    _add_tube(
        bm_ca,
        [(-0.015, -0.095, 0.405), (-0.135, -0.175, 0.365), (-0.215, -0.115, 0.315), (-0.205, 0.035, 0.285), (-0.115, 0.145, 0.260)],
        [0.013, 0.011, 0.010, 0.008, 0.006],
        segs=10,
        mat_idx=0,
    )
    # Right marginal branch
    _add_tube(
        bm_ca,
        [(-0.185, -0.145, 0.328), (-0.155, -0.185, 0.235), (-0.095, -0.195, 0.145)],
        [0.008, 0.006, 0.004],
        segs=8,
        mat_idx=0,
    )
    _finalize_bmesh_to_object("Coronary_Arteries_Tree", bm_ca, [mat_aorta])

    # 6. Cardiac_Veins_Tree (great cardiac vein + tributaries alongside arteries)
    bm_cv = bmesh.new()
    _add_tube(
        bm_cv,
        [(0.115, -0.175, 0.065), (0.098, -0.222, 0.155), (0.088, -0.234, 0.255), (0.082, -0.205, 0.355), (0.175, -0.130, 0.378), (0.242, 0.015, 0.362), (0.165, 0.155, 0.335), (0.045, 0.185, 0.340)],
        [0.005, 0.007, 0.009, 0.011, 0.012, 0.014, 0.016, 0.018],
        segs=10,
        mat_idx=0,
    )
    _add_tube(
        bm_cv,
        [(0.020, 0.190, 0.145), (0.035, 0.198, 0.245), (0.045, 0.185, 0.335)],
        [0.005, 0.008, 0.011],
        segs=8,
        mat_idx=0,
    )
    _finalize_bmesh_to_object("Cardiac_Veins_Tree", bm_cv, [mat_vein])

    # 7. Epicardial_Adipose_Pads (soft fat ribbons nestled in anterior/AV sulci)
    bm_fat = bmesh.new()
    _add_tube(
        bm_fat,
        [(0.035, -0.165, 0.380), (0.060, -0.215, 0.305), (0.075, -0.228, 0.215), (0.095, -0.205, 0.130)],
        [0.032, 0.028, 0.024, 0.018],
        segs=10,
        mat_idx=0,
    )
    _add_tube(
        bm_fat,
        [(-0.045, -0.155, 0.390), (-0.135, -0.170, 0.360), (-0.200, -0.105, 0.320)],
        [0.028, 0.026, 0.022],
        segs=10,
        mat_idx=0,
    )
    _finalize_bmesh_to_object("Epicardial_Adipose_Pads", bm_fat, [mat_adipose])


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
