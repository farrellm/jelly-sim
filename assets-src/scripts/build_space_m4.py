"""Build PR-14 Island Ring 1, Quiet Space Corner, Dug Hole & Gumdrop Asset Pack.

Generates:
  - assets-src/blend/space_m4.blend
  - public/assets/models/island_ring1.glb       (<= 2,200 tris, <= 85 KB, docks flush to island_ring0.glb)
  - public/assets/models/quiet_space_corner.glb (<= 1,200 tris, <= 65 KB, hammock + lollipop shade tree)
  - public/assets/models/dug_hole.glb           (<= 350 tris,   <= 20 KB, instancing-ready dug hole divot)
  - public/assets/models/gumdrop.glb            (<= 350 tris,   <= 20 KB, instancing-ready glossy gumdrop)
  - public/assets/icons/island_ring1.png        (128x128 transparent RGBA studio icon)
  - public/assets/icons/quiet_space_corner.png  (128x128 transparent RGBA studio icon)
  - public/assets/icons/dug_hole.png            (128x128 transparent RGBA studio icon)
  - public/assets/icons/gumdrop.png             (128x128 transparent RGBA studio icon)

Can be executed inside Blender MCP (`execute_blender_code` / `execute_blender_code_for_cli`)
or headless via:
    blender --background --python assets-src/scripts/build_space_m4.py
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import common  # noqa: E402


# ---------------------------------------------------------------------------
# Shared Low-Poly Geometry Helpers
# ---------------------------------------------------------------------------

def _organic_radius_factor(angle: float, amp: float = 0.022) -> float:
    """Exact deterministic sinusoidal undulation shared with `build_core_island.py`.

    Matching this function along the `RING0_TOP_RADIUS` seam guarantees zero
    seam gaps and zero coplanar Z-fighting where Ring 1 docks around Ring 0.
    """
    return (
        1.0
        + amp * math.sin(3.0 * angle + 0.4)
        + (amp * 0.55) * math.cos(5.0 * angle - 0.8)
    )


def _add_box(
    bm: bmesh.types.BMesh,
    size_xyz: tuple[float, float, float],
    center_xyz: tuple[float, float, float],
    mat_idx: int,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
    smooth: bool = False,
) -> list[bmesh.types.BMFace]:
    """Append an axis-aligned or rotated box to `bm`."""
    xform = (
        Matrix.Translation(center_xyz)
        @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
        @ Matrix.Diagonal((size_xyz[0], size_xyz[1], size_xyz[2], 1.0))
    )
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=xform)
    faces = list({f for v in ret["verts"] for f in v.link_faces})
    for f in faces:
        f.material_index = mat_idx
        f.smooth = smooth
    return faces


def _add_cylinder(
    bm: bmesh.types.BMesh,
    segments: int,
    radius1: float,
    radius2: float,
    depth: float,
    center_xyz: tuple[float, float, float],
    mat_idx: int,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
    smooth: bool = False,
) -> list[bmesh.types.BMFace]:
    """Append a capped cylinder/cone to `bm`."""
    xform = (
        Matrix.Translation(center_xyz)
        @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    )
    ret = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius1,
        radius2=radius2,
        depth=depth,
        matrix=xform,
    )
    faces = list({f for v in ret["verts"] for f in v.link_faces})
    for f in faces:
        f.material_index = mat_idx
        f.smooth = smooth
    return faces


def _add_uvsphere(
    bm: bmesh.types.BMesh,
    u_segments: int,
    v_segments: int,
    radius: float,
    center_xyz: tuple[float, float, float],
    scale_xyz: tuple[float, float, float],
    mat_idx: int,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
    smooth: bool = True,
) -> list[bmesh.types.BMFace]:
    """Append a transformed UV sphere to `bm`."""
    xform = (
        Matrix.Translation(center_xyz)
        @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
        @ Matrix.Diagonal((scale_xyz[0], scale_xyz[1], scale_xyz[2], 1.0))
    )
    ret = bmesh.ops.create_uvsphere(
        bm,
        u_segments=u_segments,
        v_segments=v_segments,
        radius=radius,
        matrix=xform,
    )
    faces = list({f for v in ret["verts"] for f in v.link_faces})
    for f in faces:
        f.material_index = mat_idx
        f.smooth = smooth
    return faces


def _add_icosphere(
    bm: bmesh.types.BMesh,
    subdivisions: int,
    radius: float,
    center_xyz: tuple[float, float, float],
    scale_xyz: tuple[float, float, float],
    mat_idx: int,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
    smooth: bool = False,
    ruffle: float = 0.0,
) -> list[bmesh.types.BMFace]:
    """Append a transformed icosphere with optional deterministic clay ruffle."""
    xform = (
        Matrix.Translation(center_xyz)
        @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
        @ Matrix.Diagonal((scale_xyz[0], scale_xyz[1], scale_xyz[2], 1.0))
    )
    ret = bmesh.ops.create_icosphere(
        bm,
        subdivisions=subdivisions,
        radius=radius,
    )
    for idx, v in enumerate(ret["verts"]):
        p = v.co.copy()
        if ruffle > 0.0:
            wave = 1.0 + ruffle * math.sin(idx * 2.41 + p.x * 6.5 + p.y * 5.3)
            p *= wave
        v.co = xform @ p
    faces = list({f for v in ret["verts"] for f in v.link_faces})
    for f in faces:
        f.material_index = mat_idx
        f.smooth = smooth
    return faces


def _add_tube_between(
    bm: bmesh.types.BMesh,
    p0: Vector,
    p1: Vector,
    radius: float,
    segments: int,
    mat_idx: int,
    smooth: bool = True,
) -> list[bmesh.types.BMFace]:
    """Append a capped cylinder spanning cleanly from `p0` to `p1`."""
    diff = p1 - p0
    length = diff.length
    if length < 1e-5:
        return []
    mid = (p0 + p1) * 0.5
    rot_quat = diff.normalized().to_track_quat("Z", "Y")
    xform = Matrix.Translation(mid) @ rot_quat.to_matrix().to_4x4()
    ret = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius,
        radius2=radius,
        depth=length,
        matrix=xform,
    )
    faces = list({f for v in ret["verts"] for f in v.link_faces})
    for f in faces:
        f.material_index = mat_idx
        f.smooth = smooth
    return faces


def _create_multimat_mesh_object(
    name: str,
    bm: bmesh.types.BMesh,
    collection: bpy.types.Collection,
    materials: list[bpy.types.Material],
) -> bpy.types.Object:
    """Create a mesh object preserving per-face material_index and smooth flags."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for mat in materials:
        mesh.materials.append(mat)
    mesh.update()

    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    return obj


# ---------------------------------------------------------------------------
# 1. Island Ring 1 Expansion Terrain (island_ring1.glb)
# ---------------------------------------------------------------------------

def _build_ring1_terrain_mesh(collection: bpy.types.Collection) -> bpy.types.Object:
    """Create the watertight annular candy-meadow Ring 1 terrain docking flush to Ring 0.

    Ring 0's flat Z=0 grass plateau ends at `r = RING0_TOP_RADIUS * f(angle, 0.016)`
    across 24 segments (`angle = 2*pi*s / 24`). Ring 1 starts at those exact seam
    vertices and expands outward to `RING1_TOP_RADIUS = 7.25m`, with a sculpted
    gingerbread-wafer cliff whose inner return wall tucks strictly inside Ring 0's
    lower cliff core — guaranteeing zero seam gaps and zero coplanar Z-fighting.
    """
    bm = bmesh.new()
    segs = 24

    # Closed annular profile loop (11 rings): (radius, z, undulation_amp, apply_z_jitter)
    ring_specs: list[tuple[float, float, float, bool]] = [
        (common.RING1_INNER_RADIUS, 0.0, 0.016, False),           # 0: exact Ring 0 top seam
        (common.RING1_PAD_RING_DISTANCE, 0.0, 0.016, False),      # 1: mid flat plateau
        (common.RING1_TOP_RADIUS, 0.0, 0.016, False),             # 2: outer flat plateau edge
        (common.RING1_OUTER_RADIUS - 0.12, -0.09, 0.022, False),  # 3: upper grass bevel
        (common.RING1_OUTER_RADIUS, -0.26, 0.025, False),         # 4: outer rounded grass lip
        (common.RING1_OUTER_RADIUS - 0.15, -0.46, 0.028, True),   # 5: grass overhang underside
        (common.RING1_TOP_RADIUS - 0.18, -0.96, 0.042, True),     # 6: upper biscuit cliff
        (6.05, -1.52, 0.056, True),                               # 7: mid biscuit cliff
        (4.65, -1.94, 0.062, True),                               # 8: lower caramel cliff shelf
        (2.75, -1.55, 0.045, False),                              # 9: inner cliff tuck (inside Ring 0)
        (3.95, -0.75, 0.030, False),                              # 10: inner return wall (inside Ring 0)
    ]

    rings: list[list[bmesh.types.BMVert]] = []
    for r_idx, (radius, z_val, amp, use_jitter) in enumerate(ring_specs):
        ring_verts: list[bmesh.types.BMVert] = []
        for s in range(segs):
            angle = (2.0 * math.pi * s) / segs
            f = _organic_radius_factor(angle, amp=amp)
            z_jitter = 0.0
            if use_jitter:
                z_jitter = 0.058 * math.sin(4.0 * angle + r_idx * 1.1)
            x = radius * f * math.cos(angle)
            y = radius * f * math.sin(angle)
            ring_verts.append(bm.verts.new((x, y, z_val + z_jitter)))
        rings.append(ring_verts)

    # Material slots:
    #   0: grass_mint (flat top meadow)
    #   1: grass_rim (rounded candy-grass overhang lip)
    #   2: cliff_biscuit (upper wafer-clay cliff)
    #   3: cliff_caramel (lower caramel underside & inner cliff return)
    band_materials = [
        0,  # 0 -> 1: inner flat grass plateau
        0,  # 1 -> 2: outer flat grass plateau
        1,  # 2 -> 3: upper grass bevel
        1,  # 3 -> 4: outer grass lip
        1,  # 4 -> 5: grass overhang underside
        2,  # 5 -> 6: upper biscuit cliff
        2,  # 6 -> 7: mid biscuit cliff
        3,  # 7 -> 8: caramel lower rock
        3,  # 8 -> 9: caramel underside curving into Ring 0
        3,  # 9 -> 10: inner cliff return wall
        2,  # 10 -> 0: inner collar rising to meet Ring 0 rim
    ]

    n_rings = len(rings)
    for r_idx, mat_idx in enumerate(band_materials):
        r_a = rings[r_idx]
        r_b = rings[(r_idx + 1) % n_rings]
        for s in range(segs):
            s_next = (s + 1) % segs
            face = bm.faces.new((r_a[s], r_b[s], r_b[s_next], r_a[s_next]))
            face.material_index = mat_idx

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("island_ring1_base")
    bm.to_mesh(mesh)
    bm.free()

    # Keep flat top plateau (slot 0) crisp upward normal so Ring 0 <-> Ring 1 seam has
    # zero dark shading crease; smooth the rounded candy-grass rim (slot 1); facet cliffs.
    for poly in mesh.polygons:
        poly.use_smooth = poly.material_index == 1
    mesh.update()

    obj = bpy.data.objects.new("island_ring1_base", mesh)
    collection.objects.link(obj)
    for mat_name in ("grass_mint", "grass_rim", "cliff_biscuit", "cliff_caramel"):
        obj.data.materials.append(common.get_or_create_material(mat_name))
    return obj


def _build_ring1_shoreline_rocks(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Place charming low-poly shoreline pebbles along Ring 1's outer rim."""
    rocks: list[bpy.types.Object] = []
    # (angle_deg, radius, z, scale_xyz, rot_z_deg, mat_name)
    rock_specs = [
        (12.0, 7.36, -0.10, (0.48, 0.36, 0.25), 20.0, "rock_lavender"),
        (20.0, 7.49, -0.18, (0.26, 0.22, 0.16), 55.0, "sand_cream"),
        (48.0, 7.38, -0.11, (0.42, 0.32, 0.23), 105.0, "rock_slate"),
        (104.0, 7.35, -0.09, (0.46, 0.34, 0.25), 40.0, "rock_lavender"),
        (112.0, 7.50, -0.17, (0.24, 0.20, 0.16), 88.0, "sand_cream"),
        (164.0, 7.38, -0.11, (0.44, 0.33, 0.24), 195.0, "rock_slate"),
        (198.0, 7.36, -0.10, (0.42, 0.32, 0.24), 140.0, "sand_cream"),
        (228.0, 7.39, -0.11, (0.46, 0.34, 0.25), 72.0, "rock_lavender"),
        (282.0, 7.36, -0.10, (0.44, 0.32, 0.23), 25.0, "rock_slate"),
        (290.0, 7.50, -0.18, (0.25, 0.21, 0.16), 118.0, "sand_cream"),
        (338.0, 7.38, -0.11, (0.42, 0.31, 0.24), 160.0, "rock_lavender"),
    ]

    for idx, (ang_deg, rad, z_pos, scale, rot_z, mat_name) in enumerate(rock_specs):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.0)
        for v in bm.verts:
            if v.co.z < -0.25:
                v.co.z = -0.25 + (v.co.z + 0.25) * 0.45
        ang = math.radians(ang_deg)
        f = _organic_radius_factor(ang, amp=0.016)
        x = rad * f * math.cos(ang)
        y = rad * f * math.sin(ang)
        xform = (
            Matrix.Translation((x, y, z_pos))
            @ Matrix.Rotation(math.radians(rot_z), 4, "Z")
            @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        )
        bmesh.ops.transform(bm, matrix=xform, verts=bm.verts)
        rock_obj = common.create_mesh_object(
            f"_ring1_shore_rock_{idx}",
            bm,
            collection,
            material=common.get_or_create_material(mat_name),
            smooth=False,
        )
        rocks.append(rock_obj)
    return rocks


def _build_ring1_meadow_accents(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Add pastel candy blossoms and grass tufts in 6 outer meadow pockets between Ring 1 pads."""
    accents: list[bpy.types.Object] = []
    flower_colors = [
        "flower_lavender",
        "flower_strawberry",
        "flower_lemon",
        "flower_lavender",
        "flower_strawberry",
        "flower_lemon",
    ]

    # Pockets at 15, 75, 135, 195, 255, 315 deg — cleanly midway between Ring 1 plot pads!
    for i in range(6):
        ang = math.radians(15.0 + i * 60.0)
        fx = 6.72 * math.cos(ang)
        fy = 6.72 * math.sin(ang)

        bm_flower = bmesh.new()
        mat_petal = common.get_or_create_material(flower_colors[i])
        mat_center = common.get_or_create_material("flower_center")
        mat_tuft = common.get_or_create_material("grass_tuft")

        # 3 crisp grass blades framing the candy blossom
        for b_idx in range(3):
            b_ang = ang + math.radians(b_idx * 120.0 + 30.0)
            bx = fx + 0.24 * math.cos(b_ang)
            by = fy + 0.24 * math.sin(b_ang)
            ret = bmesh.ops.create_cone(
                bm_flower,
                cap_ends=True,
                cap_tris=False,
                segments=4,
                radius1=0.068,
                radius2=0.006,
                depth=0.23,
                matrix=(
                    Matrix.Translation((bx, by, 0.105))
                    @ Matrix.Rotation(b_ang, 4, "Z")
                    @ Matrix.Rotation(math.radians(16.0), 4, "Y")
                ),
            )
            for v in ret["verts"]:
                for f in v.link_faces:
                    f.material_index = 2

        # 5 plump candy petals (compact 4-sided diamond cushions)
        for p_idx in range(5):
            p_ang = math.radians(p_idx * 72.0 + i * 21.0)
            px = fx + 0.12 * math.cos(p_ang)
            py = fy + 0.12 * math.sin(p_ang)
            ret = bmesh.ops.create_cone(
                bm_flower,
                cap_ends=True,
                cap_tris=False,
                segments=4,
                radius1=0.078,
                radius2=0.056,
                depth=0.055,
                matrix=Matrix.Translation((px, py, 0.075)),
            )
            for v in ret["verts"]:
                for f in v.link_faces:
                    f.material_index = 0

        # Warm lemon-cream flower center button
        ret = bmesh.ops.create_cone(
            bm_flower,
            cap_ends=True,
            cap_tris=False,
            segments=5,
            radius1=0.064,
            radius2=0.048,
            depth=0.065,
            matrix=Matrix.Translation((fx, fy, 0.095)),
        )
        for v in ret["verts"]:
            for f in v.link_faces:
                f.material_index = 1

        bmesh.ops.recalc_face_normals(bm_flower, faces=bm_flower.faces)
        mesh = bpy.data.meshes.new(f"_ring1_meadow_accent_{i}")
        bm_flower.to_mesh(mesh)
        bm_flower.free()
        for poly in mesh.polygons:
            poly.use_smooth = poly.material_index in (0, 1)
        mesh.update()

        obj = bpy.data.objects.new(f"_ring1_meadow_accent_{i}", mesh)
        collection.objects.link(obj)
        obj.data.materials.append(mat_petal)
        obj.data.materials.append(mat_center)
        obj.data.materials.append(mat_tuft)
        accents.append(obj)

    return accents


def _create_shared_plot_pad_mesh() -> bpy.types.Mesh:
    """Create a single reusable plot pad mesh datablock shared by Ring 1's 12 pads.

    Instancing one shared mesh across `plot_pad_7`..`plot_pad_18` cuts glTF binary
    size by ~50 KB while preserving all 12 raycastable child nodes for Three.js.
    """
    bm = bmesh.new()
    segs = 12
    r_outer = common.RING0_PAD_RADIUS
    r_inner = common.RING0_PAD_RADIUS - 0.11
    h_rim = 0.032
    h_soil = 0.026

    outer_bot = []
    outer_top = []
    inner_top = []
    for s in range(segs):
        ang = (2.0 * math.pi * s) / segs + math.radians(15.0)
        ca, sa = math.cos(ang), math.sin(ang)
        outer_bot.append(bm.verts.new((r_outer * ca, r_outer * sa, 0.0)))
        outer_top.append(bm.verts.new(((r_outer - 0.03) * ca, (r_outer - 0.03) * sa, h_rim)))
        inner_top.append(bm.verts.new((r_inner * ca, r_inner * sa, h_soil)))

    soil_center = bm.verts.new((0.0, 0.0, h_soil))

    for s in range(segs):
        s_next = (s + 1) % segs
        f_side = bm.faces.new((outer_bot[s], outer_bot[s_next], outer_top[s_next], outer_top[s]))
        f_side.material_index = 0
        f_collar = bm.faces.new((outer_top[s], outer_top[s_next], inner_top[s_next], inner_top[s]))
        f_collar.material_index = 0
        f_soil = bm.faces.new((soil_center, inner_top[s], inner_top[s_next]))
        f_soil.material_index = 1

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("PlotPadRing1Mesh")
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = False
    mesh.materials.append(common.get_or_create_material("pad_trim"))
    mesh.materials.append(common.get_or_create_material("pad_soil"))
    mesh.update()
    return mesh


def _build_plot_pad(
    name: str,
    x: float,
    y: float,
    pad_mesh: bpy.types.Mesh,
    collection: bpy.types.Collection,
    parent: bpy.types.Object,
) -> bpy.types.Object:
    """Create a canonical raycastable Ring 1 plot pad instance at `(x, y, 0.0)`."""
    pad_obj = bpy.data.objects.new(name, pad_mesh)
    collection.objects.link(pad_obj)
    pad_obj.parent = parent
    pad_obj.location = (x, y, common.ISLAND_SURFACE_Z)
    pad_obj.rotation_euler = (0.0, 0.0, 0.0)
    pad_obj.scale = (1.0, 1.0, 1.0)
    return pad_obj


def build_island_ring1(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Assemble `island_ring1` and its 12 child plot pads (`plot_pad_7`..`plot_pad_18`)."""
    terrain = _build_ring1_terrain_mesh(collection)
    rocks = _build_ring1_shoreline_rocks(collection)
    accents = _build_ring1_meadow_accents(collection)

    ring1_root = common.join_mesh_objects(
        [terrain, *rocks, *accents],
        name="island_ring1",
        collection=collection,
    )
    common.normalize_terrain_origin(ring1_root)

    shared_pad_mesh = _create_shared_plot_pad_mesh()
    pads = [
        _build_plot_pad(pad_name, px, py, shared_pad_mesh, collection, ring1_root)
        for pad_name, px, py in common.RING1_PLOT_PADS
    ]
    return [ring1_root, *pads]


# ---------------------------------------------------------------------------
# 2. Quiet Space Corner — Cozy Hammock & Lollipop Shade Tree (quiet_space_corner.glb)
# ---------------------------------------------------------------------------

def _add_swirl_lollipop_head(
    bm: bmesh.types.BMesh,
    center: Vector,
    radius: float,
    thickness: float,
    rot_euler: tuple[float, float, float],
    radial_segs: int,
    mat_primary: int,
    mat_cream: int,
    mat_accent: int,
) -> None:
    """Build a plump beveled candy lollipop disc with glossy pinwheel swirl stripes."""
    xform = Matrix.Translation(center) @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()

    # Profile in local disc coordinates: X/Z form the lollipop face, Y is thickness (front = -Y)
    # 4 radial profile rings per face + outer rim bevel -> super juicy candy silhouette
    r_inner = radius * 0.34
    r_mid = radius * 0.72
    r_edge = radius * 0.96
    half_t = thickness * 0.5

    front_center = bm.verts.new(xform @ Vector((0.0, -half_t * 1.12, 0.0)))
    back_center = bm.verts.new(xform @ Vector((0.0, half_t * 1.12, 0.0)))

    f_inner: list[bmesh.types.BMVert] = []
    f_mid: list[bmesh.types.BMVert] = []
    f_edge: list[bmesh.types.BMVert] = []
    b_edge: list[bmesh.types.BMVert] = []
    b_mid: list[bmesh.types.BMVert] = []
    b_inner: list[bmesh.types.BMVert] = []

    for s in range(radial_segs):
        ang = (2.0 * math.pi * s) / radial_segs
        ca, sa = math.cos(ang), math.sin(ang)
        # Subtle helical swirl offset across radial rings so stripes curve like a real lollipop!
        ang_mid = ang + 0.34
        ang_edge = ang + 0.68
        cm, sm = math.cos(ang_mid), math.sin(ang_mid)
        ce, se = math.cos(ang_edge), math.sin(ang_edge)

        f_inner.append(bm.verts.new(xform @ Vector((r_inner * ca, -half_t * 1.05, r_inner * sa))))
        f_mid.append(bm.verts.new(xform @ Vector((r_mid * cm, -half_t * 0.96, r_mid * sm))))
        f_edge.append(bm.verts.new(xform @ Vector((r_edge * ce, -half_t * 0.55, r_edge * se))))
        b_edge.append(bm.verts.new(xform @ Vector((r_edge * ce, half_t * 0.55, r_edge * se))))
        b_mid.append(bm.verts.new(xform @ Vector((r_mid * cm, half_t * 0.96, r_mid * sm))))
        b_inner.append(bm.verts.new(xform @ Vector((r_inner * ca, half_t * 1.05, r_inner * sa))))

    # 3-color candy pinwheel stripe pattern (pink / cream / mint / cream)
    stripe_mats = [mat_primary, mat_cream, mat_accent, mat_cream]

    for s in range(radial_segs):
        sn = (s + 1) % radial_segs
        mi = stripe_mats[(s // 2) % len(stripe_mats)]

        # Front face (facing -Y)
        for verts in (
            (front_center, f_inner[sn], f_inner[s]),
            (f_inner[s], f_inner[sn], f_mid[sn], f_mid[s]),
            (f_mid[s], f_mid[sn], f_edge[sn], f_edge[s]),
            # Rounded outer candy rim
            (f_edge[s], f_edge[sn], b_edge[sn], b_edge[s]),
            # Back face (facing +Y)
            (b_edge[s], b_edge[sn], b_mid[sn], b_mid[s]),
            (b_mid[s], b_mid[sn], b_inner[sn], b_inner[s]),
            (back_center, b_inner[s], b_inner[sn]),
        ):
            f = bm.faces.new(verts)
            f.material_index = mi
            f.smooth = True


def build_quiet_space_corner(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Build the serene Quiet Space Corner: cozy hammock, lollipop shade tree & zen stump.

    Fits comfortably on a 0.86m plot pad (footprint radius ~0.68m, height ~1.62m),
    front facing -Y (Three.js +Z), <= 1,200 tris, <= 65 KB.
    Includes distinct child mesh `HammockBed` (for gentle sway animation) and
    `RestSocket` Empty for snapping a calming Jelly Bean into the hammock!
    """
    mat_sand = common.get_or_create_material("sand_cream")          # 0
    mat_trim = common.get_or_create_material("pad_trim")            # 1
    mat_wood = common.get_or_create_material("wood_wafer")          # 2
    mat_bark = common.get_or_create_material("bark_warm")           # 3
    mat_stick = common.get_or_create_material("lollipop_stick")     # 4
    mat_lolli_pink = common.get_or_create_material("lollipop_pink") # 5
    mat_cream = common.get_or_create_material("cream_frosting")     # 6
    mat_lolli_mint = common.get_or_create_material("lollipop_mint") # 7
    mat_gold = common.get_or_create_material("brass_gold")          # 8
    mat_rock = common.get_or_create_material("rock_lavender")       # 9
    mat_porcelain = common.get_or_create_material("porcelain_white")  # 10
    mat_leaf = common.get_or_create_material("grass_tuft")          # 11

    bm = bmesh.new()

    # 1. Cozy circular sand/cream relaxation mat grounded at Z = 0.0
    _add_cylinder(
        bm,
        segments=12,
        radius1=0.66,
        radius2=0.63,
        depth=0.032,
        center_xyz=(0.0, 0.0, 0.016),
        mat_idx=1,
        smooth=False,
    )
    _add_cylinder(
        bm,
        segments=12,
        radius1=0.57,
        radius2=0.56,
        depth=0.012,
        center_xyz=(0.0, 0.0, 0.036),
        mat_idx=0,
        smooth=False,
    )

    # 2. Iconic Giant Swirl Lollipop Shade Tree (back-left, leaning gracefully over hammock)
    tree_base = Vector((-0.24, 0.25, 0.03))
    tree_top = Vector((-0.09, 0.14, 1.06))
    _add_tube_between(bm, tree_base, tree_top, radius=0.056, segments=8, mat_idx=4, smooth=True)

    # Candy collar & bow at base of lollipop head
    _add_cylinder(
        bm,
        segments=8,
        radius1=0.092,
        radius2=0.075,
        depth=0.068,
        center_xyz=(-0.105, 0.15, 0.95),
        mat_idx=5,
        rot_euler=(math.radians(8.0), math.radians(8.0), 0.0),
        smooth=True,
    )

    # Hero swirl lollipop disc canopy angled slightly forward to shade the hammock
    _add_swirl_lollipop_head(
        bm,
        center=Vector((-0.07, 0.13, 1.24)),
        radius=0.44,
        thickness=0.145,
        rot_euler=(math.radians(-16.0), math.radians(8.0), math.radians(14.0)),
        radial_segs=16,
        mat_primary=5,
        mat_cream=6,
        mat_accent=7,
    )

    # Charming companion mini-lollipop sapling framed cleanly behind back-right of hammock
    mini_base = Vector((0.25, 0.34, 0.03))
    mini_top = Vector((0.30, 0.31, 0.58))
    _add_tube_between(bm, mini_base, mini_top, radius=0.030, segments=6, mat_idx=4, smooth=True)
    _add_swirl_lollipop_head(
        bm,
        center=Vector((0.32, 0.30, 0.69)),
        radius=0.175,
        thickness=0.075,
        rot_euler=(math.radians(-12.0), math.radians(-10.0), math.radians(-18.0)),
        radial_segs=8,
        mat_primary=7,
        mat_cream=6,
        mat_accent=5,
    )

    # 3. Sturdy Outward-Angled Wooden Hammock Posts + Brass Hooks (spanning left <-> right)
    post_y = -0.10
    for sgn in (-1.0, 1.0):
        foot_pt = Vector((sgn * 0.43, post_y, 0.03))
        top_pt = Vector((sgn * 0.52, post_y, 0.60))
        _add_tube_between(bm, foot_pt, top_pt, radius=0.044, segments=6, mat_idx=2, smooth=False)

        # Ground base collar
        _add_cylinder(
            bm,
            segments=6,
            radius1=0.072,
            radius2=0.056,
            depth=0.06,
            center_xyz=(sgn * 0.43, post_y, 0.05),
            mat_idx=3,
            smooth=False,
        )

        # Cute cream-frosting finial knob atop each post
        _add_uvsphere(
            bm,
            u_segments=8,
            v_segments=5,
            radius=0.062,
            center_xyz=(sgn * 0.53, post_y, 0.635),
            scale_xyz=(1.0, 1.0, 0.88),
            mat_idx=6,
            smooth=True,
        )

        # Brass hammock hook ring facing inward
        _add_cylinder(
            bm,
            segments=6,
            radius1=0.026,
            radius2=0.026,
            depth=0.055,
            center_xyz=(sgn * 0.465, post_y, 0.515),
            mat_idx=8,
            rot_euler=(0.0, math.radians(90.0), 0.0),
            smooth=True,
        )

    # 4. Tranquil Zen Details: mini wafer-wood side stool + pastel teacup with tea + zen pebbles
    _add_cylinder(
        bm,
        segments=6,
        radius1=0.105,
        radius2=0.095,
        depth=0.175,
        center_xyz=(0.32, -0.36, 0.118),
        mat_idx=3,
        smooth=False,
    )
    # Saucer + cup + warm honey-tea disc inside rim
    _add_cylinder(
        bm,
        segments=6,
        radius1=0.074,
        radius2=0.078,
        depth=0.014,
        center_xyz=(0.32, -0.36, 0.212),
        mat_idx=6,
        smooth=True,
    )
    _add_cylinder(
        bm,
        segments=6,
        radius1=0.052,
        radius2=0.062,
        depth=0.072,
        center_xyz=(0.32, -0.36, 0.252),
        mat_idx=10,
        smooth=True,
    )
    _add_cylinder(
        bm,
        segments=6,
        radius1=0.050,
        radius2=0.050,
        depth=0.010,
        center_xyz=(0.32, -0.36, 0.286),
        mat_idx=2,
        smooth=False,
    )
    # Two smooth zen pebbles & grass tuft tucked near the lollipop trunk
    _add_icosphere(
        bm,
        subdivisions=1,
        radius=0.095,
        center_xyz=(-0.38, 0.15, 0.075),
        scale_xyz=(1.25, 0.95, 0.58),
        mat_idx=9,
        rot_euler=(0.0, 0.0, math.radians(24.0)),
        smooth=False,
    )
    _add_icosphere(
        bm,
        subdivisions=1,
        radius=0.062,
        center_xyz=(-0.37, 0.15, 0.145),
        scale_xyz=(1.15, 0.92, 0.55),
        mat_idx=6,
        rot_euler=(0.0, 0.0, math.radians(-18.0)),
        smooth=False,
    )
    for k in range(3):
        ang = math.radians(k * 120.0 + 18.0)
        _add_cylinder(
            bm,
            segments=4,
            radius1=0.032,
            radius2=0.004,
            depth=0.14,
            center_xyz=(-0.14 + 0.08 * math.cos(ang), 0.34 + 0.08 * math.sin(ang), 0.095),
            mat_idx=11,
            rot_euler=(math.radians(14.0) * math.sin(ang), -math.radians(14.0) * math.cos(ang), ang),
            smooth=False,
        )

    corner_mats = [
        mat_sand, mat_trim, mat_wood, mat_bark, mat_stick,
        mat_lolli_pink, mat_cream, mat_lolli_mint, mat_gold,
        mat_rock, mat_porcelain, mat_leaf,
    ]
    corner_obj = _create_multimat_mesh_object("quiet_space_corner", bm, collection, corner_mats)
    common.normalize_origin_to_base(corner_obj, center_xy=False, target_z=0.0)

    # 5. Distinct `HammockBed` child mesh (pivoted at the hammock hook line Z = 0.515 for rocking!)
    mat_sky = common.get_or_create_material("hammock_sky")      # 0
    mat_lilac = common.get_or_create_material("hammock_lilac")  # 1
    mat_rope = common.get_or_create_material("hammock_rope")    # 2
    mat_pillow = common.get_or_create_material("bed_pillow")    # 3
    # cream_frosting = 4, wood_wafer = 5

    bm_ham = bmesh.new()
    pivot_y = post_y
    pivot_z = 0.515

    # Graceful catenary hammock cloth slung below pivot (local X in [-0.34, +0.34], local Z sagging to -0.22)
    u_steps = 6   # lengthwise along X
    v_steps = 3   # crosswise across Y
    cloth_top: list[list[bmesh.types.BMVert]] = []
    cloth_bot: list[list[bmesh.types.BMVert]] = []
    cloth_thick = 0.026

    for ui in range(u_steps + 1):
        u = -1.0 + 2.0 * (ui / u_steps)  # -1 .. +1
        x = u * 0.335
        # Catenary sag deepest at center u=0 (-0.21m), rising to -0.04m at spreader bars
        sag_z = -0.215 + 0.165 * (u * u)
        # Width widest in middle (0.21m half-width), tapering nicely toward wooden spreader bars (0.14m)
        half_w = 0.215 - 0.070 * (u * u)

        row_t: list[bmesh.types.BMVert] = []
        row_b: list[bmesh.types.BMVert] = []
        for vi in range(v_steps + 1):
            v = -1.0 + 2.0 * (vi / v_steps)  # -1 .. +1
            y = v * half_w
            # Cradle curl upward along front/back edges
            curl_z = 0.068 * (v * v) * (1.0 - 0.55 * (u * u))
            z_top = sag_z + curl_z
            row_t.append(bm_ham.verts.new((x, y, z_top)))
            row_b.append(bm_ham.verts.new((x, y, z_top - cloth_thick)))
        cloth_top.append(row_t)
        cloth_bot.append(row_b)

    stripe_cycle = [0, 4, 1, 4]  # sky / cream / lilac / cream
    for ui in range(u_steps):
        mi = stripe_cycle[ui % len(stripe_cycle)]
        for vi in range(v_steps):
            # Top & bottom faces
            ft = bm_ham.faces.new(
                (cloth_top[ui][vi], cloth_top[ui + 1][vi], cloth_top[ui + 1][vi + 1], cloth_top[ui][vi + 1])
            )
            ft.material_index = mi
            ft.smooth = True

            fb = bm_ham.faces.new(
                (cloth_bot[ui][vi], cloth_bot[ui][vi + 1], cloth_bot[ui + 1][vi + 1], cloth_bot[ui + 1][vi])
            )
            fb.material_index = mi
            fb.smooth = True

        # Side edge hems (front vi=0, back vi=v_steps)
        ff = bm_ham.faces.new(
            (cloth_bot[ui][0], cloth_bot[ui + 1][0], cloth_top[ui + 1][0], cloth_top[ui][0])
        )
        ff.material_index = mi
        ff.smooth = False
        fk = bm_ham.faces.new(
            (cloth_top[ui][v_steps], cloth_top[ui + 1][v_steps], cloth_bot[ui + 1][v_steps], cloth_bot[ui][v_steps])
        )
        fk.material_index = mi
        fk.smooth = False

    # Close cloth end caps at spreader bars
    for vi in range(v_steps):
        fl = bm_ham.faces.new((cloth_bot[0][vi], cloth_top[0][vi], cloth_top[0][vi + 1], cloth_bot[0][vi + 1]))
        fl.material_index = 5
        fr = bm_ham.faces.new(
            (cloth_top[u_steps][vi], cloth_bot[u_steps][vi], cloth_bot[u_steps][vi + 1], cloth_top[u_steps][vi + 1])
        )
        fr.material_index = 5

    # Wooden spreader bars & V-cords connecting hammock to the brass post hooks
    for sgn in (-1.0, 1.0):
        bar_x = sgn * 0.345
        bar_z = -0.052
        _add_cylinder(
            bm_ham,
            segments=6,
            radius1=0.022,
            radius2=0.022,
            depth=0.31,
            center_xyz=(bar_x, 0.0, bar_z),
            mat_idx=5,
            rot_euler=(math.radians(90.0), 0.0, 0.0),
            smooth=False,
        )
        hook_pt = Vector((sgn * 0.455, 0.0, 0.0))
        for ry in (-0.115, 0.115):
            _add_tube_between(
                bm_ham,
                Vector((bar_x, ry, bar_z)),
                hook_pt,
                radius=0.011,
                segments=4,
                mat_idx=2,
                smooth=False,
            )

    # Plump butter-yellow marshmallow pillow nestled at the left head of the hammock
    _add_uvsphere(
        bm_ham,
        u_segments=8,
        v_segments=5,
        radius=0.092,
        center_xyz=(-0.185, 0.0, -0.105),
        scale_xyz=(0.95, 1.32, 0.56),
        mat_idx=3,
        rot_euler=(0.0, math.radians(-22.0), 0.0),
        smooth=True,
    )

    hammock_obj = _create_multimat_mesh_object(
        "HammockBed",
        bm_ham,
        collection,
        [mat_sky, mat_lilac, mat_rope, mat_pillow, mat_cream, mat_wood],
    )
    hammock_obj.parent = corner_obj
    hammock_obj.location = (0.0, pivot_y, pivot_z)

    # Empty socket seated inside the hammock cradle for BeanView's relaxed hammock pose
    rest_socket = bpy.data.objects.new("RestSocket", None)
    rest_socket.empty_display_type = "PLAIN_AXES"
    rest_socket.empty_display_size = 0.16
    rest_socket.parent = hammock_obj
    rest_socket.location = (0.02, 0.0, -0.18)
    collection.objects.link(rest_socket)

    return [corner_obj, hammock_obj, rest_socket]


# ---------------------------------------------------------------------------
# 3. Persistent Dug Hole Divot (dug_hole.glb)
# ---------------------------------------------------------------------------

def build_dug_hole(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Build a tactile persistent Dug Hole divot with tossed dirt mound (<= 350 tris, <= 20 KB).

    Designed as an instancing-ready single mesh whose recessed dark pit floor sits
    at Z = 0.014m (safely above the Z = 0.0 island ground plane to prevent Z-fighting)
    while its outer dirt berm meets Z = 0.0 cleanly.
    """
    mat_mound = common.get_or_create_material("dirt_mound")      # 0
    mat_pit = common.get_or_create_material("hole_pit_dark")     # 1
    mat_clod = common.get_or_create_material("dirt_clod")        # 2
    mat_pebble = common.get_or_create_material("rock_lavender")  # 3

    bm = bmesh.new()
    segs = 14

    # Crater profile rings: (radius, z_base, undulation_amp, mat_of_band_after)
    crater_specs = [
        (0.45, 0.000, 0.055),  # 0: outer skirt flush with grass
        (0.35, 0.115, 0.065),  # 1: raised dirt berm crest
        (0.25, 0.095, 0.045),  # 2: inner lip
        (0.20, 0.022, 0.030),  # 3: dark pit wall base
    ]

    rings: list[list[bmesh.types.BMVert]] = []
    for r_idx, (rad, z_val, amp) in enumerate(crater_specs):
        r_verts: list[bmesh.types.BMVert] = []
        for s in range(segs):
            ang = (2.0 * math.pi * s) / segs
            radial_mod = 1.0 + amp * math.sin(3.0 * ang + 0.7) + (amp * 0.6) * math.cos(5.0 * ang - 0.5)
            # Slightly taller rim toward the back (+Y) where the dug dirt piles up
            height_mod = 1.0
            if r_idx in (1, 2):
                height_mod = 1.0 + 0.24 * math.sin(ang) + 0.12 * math.cos(3.0 * ang)
            x = rad * radial_mod * math.cos(ang)
            y = rad * radial_mod * math.sin(ang)
            r_verts.append(bm.verts.new((x, y, z_val * height_mod)))
        rings.append(r_verts)

    pit_center = bm.verts.new((0.0, 0.0, 0.014))

    band_info = [
        (0, True),   # 0 -> 1: outer mound slope (dirt_mound)
        (0, True),   # 1 -> 2: berm top rim (dirt_mound)
        (1, False),  # 2 -> 3: deep shadowed pit wall (hole_pit_dark)
    ]
    for r_idx, (mi, is_smooth) in enumerate(band_info):
        ra = rings[r_idx]
        rb = rings[r_idx + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((ra[s], ra[sn], rb[sn], rb[s]))
            f.material_index = mi
            f.smooth = is_smooth

    # Pit floor fan -> hole_pit_dark (slot 1)
    inner_ring = rings[-1]
    for s in range(segs):
        sn = (s + 1) % segs
        f = bm.faces.new((pit_center, inner_ring[s], inner_ring[sn]))
        f.material_index = 1
        f.smooth = False

    # Excavated crescent dirt pile heaped along the back-right rim (3 smooth clay puffs = 60 tris)
    mound_specs = [
        ((0.14, 0.30, 0.105), (0.22, 0.165, 0.115), 0, 0.08),
        ((-0.09, 0.32, 0.088), (0.175, 0.145, 0.098), 2, 0.08),
        ((0.28, 0.17, 0.080), (0.145, 0.135, 0.088), 2, 0.07),
    ]
    for pos, scl, mi, ruf in mound_specs:
        _add_icosphere(
            bm,
            subdivisions=1,
            radius=1.0,
            center_xyz=pos,
            scale_xyz=scl,
            mat_idx=mi,
            smooth=True,
            ruffle=ruf,
        )

    # 3 cute scattered dirt clods & an unearthed pastel pebble beside the hole (60 tris)
    clod_specs = [
        ((-0.36, -0.22, 0.038), (0.072, 0.058, 0.044), 2),
        ((0.38, -0.18, 0.032), (0.056, 0.050, 0.038), 0),
        ((-0.24, -0.34, 0.034), (0.064, 0.052, 0.040), 3),  # unearthed lavender pebble!
    ]
    for pos, scl, mi in clod_specs:
        _add_icosphere(
            bm,
            subdivisions=1,
            radius=1.0,
            center_xyz=pos,
            scale_xyz=scl,
            mat_idx=mi,
            smooth=False,
            ruffle=0.06,
        )

    hole_obj = _create_multimat_mesh_object(
        "dug_hole", bm, collection, [mat_mound, mat_pit, mat_clod, mat_pebble]
    )
    common.normalize_origin_to_base(hole_obj, center_xy=False, target_z=0.0)
    return [hole_obj]


# ---------------------------------------------------------------------------
# 4. Glossy Sugar-Dusted Gumdrop (gumdrop.glb)
# ---------------------------------------------------------------------------

def build_gumdrop(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Build a glossy sugar-dusted candy Gumdrop (<= 350 tris, <= 20 KB, single mesh).

    Material slot 0 (`gumdrop_candy`) carries the glossy candy body so Three.js
    can tint instances per flavor in Gumdrop Challenge while slot 1 (`sugar_crystal`)
    remains sparkling white sugar crystals!
    """
    mat_candy = common.get_or_create_material("gumdrop_candy")  # 0
    mat_sugar = common.get_or_create_material("sugar_crystal")  # 1

    bm = bmesh.new()
    segs = 14

    # Classic plump squat gumdrop bell-dome lathe profile: (radius, z)
    profile = [
        (0.238, 0.000),  # 0: flat bottom edge
        (0.264, 0.052),  # 1: plump rounded lower cheek
        (0.252, 0.135),  # 2: lower body
        (0.220, 0.228),  # 3: classic gumdrop taper
        (0.174, 0.312),  # 4: broad rounded shoulder
        (0.112, 0.370),  # 5: soft flattened gumdrop crown
    ]

    rings: list[list[bmesh.types.BMVert]] = []
    for rad, z_val in profile:
        r_verts: list[bmesh.types.BMVert] = []
        for s in range(segs):
            ang = (2.0 * math.pi * s) / segs
            r_verts.append(bm.verts.new((rad * math.cos(ang), rad * math.sin(ang), z_val)))
        rings.append(r_verts)

    bot_center = bm.verts.new((0.0, 0.0, 0.0))
    top_center = bm.verts.new((0.0, 0.0, 0.392))

    # Flat bottom cap
    for s in range(segs):
        sn = (s + 1) % segs
        f = bm.faces.new((bot_center, rings[0][sn], rings[0][s]))
        f.material_index = 0
        f.smooth = False

    # Smooth glossy candy sides
    for r_idx in range(len(rings) - 1):
        ra = rings[r_idx]
        rb = rings[r_idx + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((ra[s], ra[sn], rb[sn], rb[s]))
            f.material_index = 0
            f.smooth = True

    # Rounded dome crown cap
    top_ring = rings[-1]
    for s in range(segs):
        sn = (s + 1) % segs
        f = bm.faces.new((top_center, top_ring[s], top_ring[sn]))
        f.material_index = 0
        f.smooth = True

    # 12 delicate sparkling faceted sugar crystal grains nestled snugly on the candy surface!
    # (12 cubes * 12 tris = 144 tris; total = 168 + 144 = 312 tris <= 350!)
    crystal_specs = [
        # (angle_deg, radius_on_surface, z, size, rot_deg_xyz)
        (16.0, 0.244, 0.125, 0.022, (22.0, 35.0, 14.0)),
        (74.0, 0.248, 0.105, 0.021, (40.0, 18.0, 52.0)),
        (134.0, 0.244, 0.135, 0.022, (16.0, 48.0, 30.0)),
        (198.0, 0.247, 0.115, 0.021, (32.0, 26.0, 64.0)),
        (258.0, 0.244, 0.140, 0.022, (44.0, 14.0, 22.0)),
        (318.0, 0.246, 0.125, 0.021, (28.0, 40.0, 18.0)),
        (42.0, 0.194, 0.265, 0.021, (36.0, 24.0, 48.0)),
        (114.0, 0.198, 0.258, 0.022, (18.0, 44.0, 12.0)),
        (186.0, 0.192, 0.272, 0.021, (48.0, 30.0, 36.0)),
        (264.0, 0.196, 0.258, 0.022, (26.0, 16.0, 58.0)),
        (332.0, 0.194, 0.265, 0.021, (34.0, 42.0, 20.0)),
        (88.0, 0.095, 0.372, 0.020, (20.0, 28.0, 44.0)),
    ]
    for ang_deg, rad, z_pos, sz, rot_deg in crystal_specs:
        ang = math.radians(ang_deg)
        cx = rad * math.cos(ang)
        cy = rad * math.sin(ang)
        _add_box(
            bm,
            size_xyz=(sz, sz, sz),
            center_xyz=(cx, cy, z_pos),
            mat_idx=1,
            rot_euler=tuple(math.radians(a) for a in rot_deg),
            smooth=False,
        )

    gumdrop_obj = _create_multimat_mesh_object("gumdrop", bm, collection, [mat_candy, mat_sugar])
    common.normalize_origin_to_base(gumdrop_obj, center_xy=True, target_z=0.0)
    return [gumdrop_obj]


# ---------------------------------------------------------------------------
# Ring 0 + Ring 1 Assembly Seam & Flush-Dock Verification Helper
# ---------------------------------------------------------------------------

def _verify_ring0_ring1_assembly(ring1_objs: list[bpy.types.Object]) -> dict[str, object]:
    """Build Ring 0 alongside Ring 1 to verify flush docking & render assembly thumbnails."""
    import build_core_island  # noqa: E402

    verify_coll = common.ensure_collection("_TempRing0Verify")
    ring0_objs = build_core_island.build_island_ring0(verify_coll)
    bpy.context.view_layer.update()

    # Verify Ring 1 top-surface inner seam matches Ring 0 top-surface outer rim with 0.0 gap
    ring0_root = ring0_objs[0]
    ring1_root = ring1_objs[0]

    r0_seam_verts = [
        Vector((v.co.x, v.co.y, v.co.z))
        for v in ring0_root.data.vertices
        if abs(v.co.z) < 1e-4 and 4.0 < math.hypot(v.co.x, v.co.y) < 4.7
    ]
    r1_seam_verts = [
        Vector((v.co.x, v.co.y, v.co.z))
        for v in ring1_root.data.vertices
        if abs(v.co.z) < 1e-4 and 4.0 < math.hypot(v.co.x, v.co.y) < 4.7
    ]
    assert len(r0_seam_verts) == 24, f"Expected 24 Ring 0 seam verts, got {len(r0_seam_verts)}"
    assert len(r1_seam_verts) == 24, f"Expected 24 Ring 1 seam verts, got {len(r1_seam_verts)}"

    max_seam_gap = 0.0
    for v1 in r1_seam_verts:
        nearest = min((v1 - v0).length for v0 in r0_seam_verts)
        max_seam_gap = max(max_seam_gap, nearest)
    assert max_seam_gap < 1e-4, f"Ring 0 <-> Ring 1 seam gap too large: {max_seam_gap:.6f}m"

    # Verify zero Z=0 coplanar radial overlap between Ring 0 and Ring 1
    r0_top_max_r = max(
        math.hypot(v.co.x, v.co.y) for v in ring0_root.data.vertices if abs(v.co.z) < 1e-4
    )
    r1_top_min_r = min(
        math.hypot(v.co.x, v.co.y) for v in ring1_root.data.vertices if abs(v.co.z) < 1e-4
    )
    # Every Ring 1 flat-top face centroid must sit strictly outside the seam contour
    r1_top_faces_ok = True
    for poly in ring1_root.data.polygons:
        if poly.material_index == 0:
            c = poly.center
            ang = math.atan2(c.y, c.x)
            seam_r = common.RING0_TOP_RADIUS * _organic_radius_factor(ang, amp=0.016)
            if math.hypot(c.x, c.y) <= seam_r:
                r1_top_faces_ok = False
                break
    assert r1_top_faces_ok, "Found Ring 1 flat-top polygon overlapping inside Ring 0 plateau!"

    # Render full overview thumbnail of Ring 0 + Ring 1 assembled together
    assembled_thumb = common.render_icon_png(
        [*ring0_objs, *ring1_objs],
        common.THUMBNAIL_DIR / "island_ring0_ring1_assembled_thumb.png",
        size=512,
        transparent=False,
        bg_hex="#BCE8FF",
        cam_azimuth_deg=34.0,
        cam_elevation_deg=24.0,
        ortho=False,
        margin=1.18,
        samples=24,
    )

    # Render close-up of the Ring 0 <-> Ring 1 seam & shoreline transition
    seam_closeup_thumb = common.render_icon_png(
        [*ring0_objs, *ring1_objs],
        common.THUMBNAIL_DIR / "island_ring0_ring1_seam_closeup_thumb.png",
        size=512,
        transparent=False,
        bg_hex="#BCE8FF",
        cam_azimuth_deg=28.0,
        cam_elevation_deg=22.0,
        ortho=False,
        margin=1.0,
        samples=24,
        center_override=(3.6, -2.5, -0.15),
        extent_override=4.2,
    )

    # Clean up temporary Ring 0 verification objects so space_m4.blend stays pure
    for obj in list(verify_coll.objects):
        data = obj.data
        bpy.data.objects.remove(obj, do_unlink=True)
        if data is not None and data.users == 0 and isinstance(data, bpy.types.Mesh):
            bpy.data.meshes.remove(data)
    bpy.context.scene.collection.children.unlink(verify_coll)
    bpy.data.collections.remove(verify_coll)

    return {
        "seam_vertex_count": len(r1_seam_verts),
        "max_seam_gap_m": round(max_seam_gap, 6),
        "ring0_top_max_r": round(r0_top_max_r, 4),
        "ring1_top_min_r": round(r1_top_min_r, 4),
        "assembled_thumb": assembled_thumb,
        "seam_closeup_thumb": seam_closeup_thumb,
    }


# ---------------------------------------------------------------------------
# Main Build Entrypoint
# ---------------------------------------------------------------------------

def main() -> dict[str, object]:
    common.ensure_dirs()
    common.reset_scene()

    ring1_coll = common.ensure_collection("IslandRing1")
    space_coll = common.ensure_collection("QuietSpaceCorner")
    hole_coll = common.ensure_collection("DugHole")
    gumdrop_coll = common.ensure_collection("Gumdrop")
    studio_coll = common.ensure_collection("Studio")

    ring1_objs = build_island_ring1(ring1_coll)
    space_objs = build_quiet_space_corner(space_coll)
    hole_objs = build_dug_hole(hole_coll)
    gumdrop_objs = build_gumdrop(gumdrop_coll)

    common.setup_world_lighting("#D7F3FF", strength=0.68)
    common.setup_studio_lights(studio_coll)

    cam_data = bpy.data.cameras.new("PreviewCamera")
    cam_data.lens = 45.0
    cam_obj = bpy.data.objects.new("PreviewCamera", cam_data)
    cam_obj.location = (10.5, -13.5, 9.2)
    studio_coll.objects.link(cam_obj)
    common.point_camera_at(cam_obj, Vector((0.0, 0.0, -0.45)))
    bpy.context.scene.camera = cam_obj

    # (name, objs, max_tris, max_bytes, icon_cam=(az, el, margin), thumb_cam=(az, el, margin))
    asset_specs = [
        ("island_ring1", ring1_objs, 2200, 85 * 1024, (32.0, 34.0, 1.22), (34.0, 24.0, 1.22)),
        ("quiet_space_corner", space_objs, 1200, 65 * 1024, (24.0, 18.0, 1.22), (26.0, 18.0, 1.32)),
        ("dug_hole", hole_objs, 350, 20 * 1024, (24.0, 38.0, 1.20), (26.0, 34.0, 1.32)),
        ("gumdrop", gumdrop_objs, 350, 20 * 1024, (22.0, 18.0, 1.28), (24.0, 18.0, 1.45)),
    ]

    models_report: dict[str, dict[str, object]] = {}
    icons_report: dict[str, dict[str, object]] = {}
    thumbs_report: dict[str, dict[str, object]] = {}

    for name, objs, max_tris, max_bytes, icon_cam, thumb_cam in asset_specs:
        glb_info = common.export_glb(objs, common.PUBLIC_MODELS_DIR / f"{name}.glb")
        models_report[name] = glb_info

        icons_report[name] = common.render_icon_png(
            objs,
            common.PUBLIC_ICONS_DIR / f"{name}.png",
            size=128,
            transparent=True,
            cam_azimuth_deg=icon_cam[0],
            cam_elevation_deg=icon_cam[1],
            ortho=True,
            margin=icon_cam[2],
            samples=32,
        )

        thumbs_report[name] = common.render_icon_png(
            objs,
            common.THUMBNAIL_DIR / f"{name}_thumb.png",
            size=512,
            transparent=False,
            bg_hex="#D7F3FF",
            cam_azimuth_deg=thumb_cam[0],
            cam_elevation_deg=thumb_cam[1],
            ortho=False,
            margin=thumb_cam[2],
            samples=24,
        )

    # Verify Ring 0 + Ring 1 seamless flush docking & render assembled thumbnails
    assembly_report = _verify_ring0_ring1_assembly(ring1_objs)

    # Restore preview scene showing Ring 1 cleanly for Blender inspection
    common.setup_world_lighting("#D7F3FF", strength=0.68)
    for name, objs, *_ in asset_specs:
        visible = name == "island_ring1"
        for obj in objs:
            obj.hide_viewport = not visible
            obj.hide_render = not visible
    bpy.context.view_layer.objects.active = ring1_objs[0]

    blend_path = common.BLEND_DIR / "space_m4.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    # Assert PR-14 budgets & normalized origins/scales
    for name, objs, max_tris, max_bytes, *_ in asset_specs:
        info = models_report[name]
        assert info["triangles"] <= max_tris, (
            f"{name} tris {info['triangles']} > {max_tris}"
        )
        assert info["size_bytes"] <= max_bytes, (
            f"{name} size {info['size_bytes']} > {max_bytes}"
        )
        root_obj = objs[0]
        assert tuple(round(c, 5) for c in root_obj.location) == (0.0, 0.0, 0.0), (
            f"{root_obj.name} origin not (0,0,0): {tuple(root_obj.location)}"
        )
        assert tuple(round(c, 5) for c in root_obj.scale) == (1.0, 1.0, 1.0), (
            f"{root_obj.name} scale not (1,1,1): {tuple(root_obj.scale)}"
        )

    return {
        "blend_path": str(blend_path),
        "models": models_report,
        "icons": icons_report,
        "thumbnails": thumbs_report,
        "ring0_ring1_assembly": assembly_report,
    }


if __name__ == "__main__":
    summary = main()
    print(summary)
