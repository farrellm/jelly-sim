"""Build PR-17 Adult Bean, Ring 2, Kitchen Annex, Jelly College, Villager Cottage,
Wearable Hats & Lee's Multi-Phone Time-Zone Dial Asset Pack via Blender MCP.

Generates:
  - assets-src/blend/village_m5.blend
  - public/assets/models/jellybean_adult.glb  (<= 1,200 tris, <= 45 KB, HatSocket + facial nodes)
  - public/assets/models/island_ring2.glb     (<= 2,500 tris, <= 85 KB, docks flush to Ring 1, 16 pads)
  - public/assets/models/kitchen_annex.glb    (<= 1,500 tris, <= 65 KB, pastry oven + counter)
  - public/assets/models/jelly_college.glb    (<= 1,500 tris, <= 65 KB, clock tower campus hall)
  - public/assets/models/villager_cottage.glb (<= 1,500 tris, <= 65 KB, pastel villager home + FrontDoor)
  - public/assets/models/grad_cap.glb         (<= 400 tris,   <= 20 KB, aligns cleanly to HatSocket)
  - public/assets/models/chef_hat.glb         (<= 400 tris,   <= 20 KB, aligns cleanly to HatSocket)
  - public/assets/models/timezone_dial.glb    (<= 1,500 tris, <= 65 KB, 4-phone rotary DialCarousel)
  - public/assets/icons/jellybean_adult.png   (128x128 transparent RGBA studio PNG)
  - public/assets/icons/island_ring2.png      (128x128 transparent RGBA studio PNG)
  - public/assets/icons/kitchen_annex.png     (128x128 transparent RGBA studio PNG)
  - public/assets/icons/jelly_college.png     (128x128 transparent RGBA studio PNG)
  - public/assets/icons/villager_cottage.png  (128x128 transparent RGBA studio PNG)
  - public/assets/icons/grad_cap.png          (128x128 transparent RGBA studio PNG)
  - public/assets/icons/chef_hat.png          (128x128 transparent RGBA studio PNG)
  - public/assets/icons/timezone_dial.png     (128x128 transparent RGBA studio PNG)

Can be executed inside Blender MCP (`execute_blender_code` / `execute_blender_code_for_cli`)
or headless via:
    blender --background --python assets-src/scripts/build_village_m5.py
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
    """Exact deterministic sinusoidal undulation shared with Ring 0 & Ring 1."""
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
) -> list[bmesh.types.BMFace]:
    """Append a transformed icosphere to `bm`."""
    xform = (
        Matrix.Translation(center_xyz)
        @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
        @ Matrix.Diagonal((scale_xyz[0], scale_xyz[1], scale_xyz[2], 1.0))
    )
    ret = bmesh.ops.create_icosphere(
        bm,
        subdivisions=subdivisions,
        radius=radius,
        matrix=xform,
    )
    faces = list({f for v in ret["verts"] for f in v.link_faces})
    for f in faces:
        f.material_index = mat_idx
        f.smooth = smooth
    return faces


def _add_torus(
    bm: bmesh.types.BMesh,
    major_radius: float,
    minor_radius: float,
    major_segs: int,
    minor_segs: int,
    center_xyz: tuple[float, float, float],
    mat_idx: int,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
    smooth: bool = True,
) -> list[bmesh.types.BMFace]:
    """Append a low-poly torus ring lying in local XY plane before `rot_euler`."""
    xform = (
        Matrix.Translation(center_xyz)
        @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    )
    rings: list[list[bmesh.types.BMVert]] = []
    for i in range(major_segs):
        theta = (2.0 * math.pi * i) / major_segs
        ct, st = math.cos(theta), math.sin(theta)
        ring: list[bmesh.types.BMVert] = []
        for j in range(minor_segs):
            phi = (2.0 * math.pi * j) / minor_segs
            cp, sp = math.cos(phi), math.sin(phi)
            r = major_radius + minor_radius * cp
            ring.append(bm.verts.new(xform @ Vector((r * ct, r * st, minor_radius * sp))))
        rings.append(ring)

    faces: list[bmesh.types.BMFace] = []
    for i in range(major_segs):
        ra = rings[i]
        rb = rings[(i + 1) % major_segs]
        for j in range(minor_segs):
            jn = (j + 1) % minor_segs
            f = bm.faces.new((ra[j], rb[j], rb[jn], ra[jn]))
            f.material_index = mat_idx
            f.smooth = smooth
            faces.append(f)
    return faces


def _build_curved_tube(
    bm: bmesh.types.BMesh,
    points: list[Vector],
    radii: list[float],
    tube_segs: int,
    mat_idx: int,
    smooth: bool = True,
) -> list[bmesh.types.BMFace]:
    """Build a closed curved tube along `points` with per-point radii."""
    rings: list[list[bmesh.types.BMVert]] = []
    n_pts = len(points)
    for i, pt in enumerate(points):
        if i == 0:
            tangent = (points[1] - points[0]).normalized()
        elif i == n_pts - 1:
            tangent = (points[-1] - points[-2]).normalized()
        else:
            tangent = (points[i + 1] - points[i - 1]).normalized()

        ref = Vector((0.0, 0.0, 1.0))
        if abs(tangent.dot(ref)) > 0.92:
            ref = Vector((1.0, 0.0, 0.0))
        binorm = tangent.cross(ref).normalized()
        norm = binorm.cross(tangent).normalized()

        r = radii[i]
        ring: list[bmesh.types.BMVert] = []
        for k in range(tube_segs):
            ang = (2.0 * math.pi * k) / tube_segs
            offset = r * (math.cos(ang) * norm + math.sin(ang) * binorm)
            ring.append(bm.verts.new(pt + offset))
        rings.append(ring)

    faces: list[bmesh.types.BMFace] = []
    for i in range(n_pts - 1):
        ra = rings[i]
        rb = rings[i + 1]
        for k in range(tube_segs):
            kn = (k + 1) % tube_segs
            f = bm.faces.new((ra[k], rb[k], rb[kn], ra[kn]))
            f.material_index = mat_idx
            f.smooth = smooth
            faces.append(f)

    f_start = bm.faces.new(list(reversed(rings[0])))
    f_start.material_index = mat_idx
    f_start.smooth = smooth
    faces.append(f_start)

    f_end = bm.faces.new(rings[-1])
    f_end.material_index = mat_idx
    f_end.smooth = smooth
    faces.append(f_end)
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


def _add_window_with_box(
    bm: bmesh.types.BMesh,
    center: Vector,
    rot_z: float,
    mat_glass: int,
    mat_frame: int,
    mat_box: int | None = None,
    mat_flower: int | None = None,
    width: float = 0.24,
    height: float = 0.26,
) -> None:
    """Add a mullioned cottage/campus window on a wall face (local front is -Y)."""
    rot_m = Matrix.Translation(center) @ Matrix.Rotation(rot_z, 4, "Z")

    def _put_box(sx: float, sy: float, sz: float, lx: float, ly: float, lz: float, mi: int) -> None:
        m = rot_m @ Matrix.Translation((lx, ly, lz)) @ Matrix.Diagonal((sx, sy, sz, 1.0))
        ret = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
        for v in ret["verts"]:
            for f in v.link_faces:
                f.material_index = mi
                f.smooth = False

    hw = width * 0.5
    hh = height * 0.5
    _put_box(width, 0.03, height, 0.0, -0.015, 0.0, mat_glass)
    _put_box(width + 0.05, 0.05, 0.032, 0.0, -0.024, hh + 0.014, mat_frame)
    _put_box(width + 0.07, 0.062, 0.036, 0.0, -0.030, -(hh + 0.016), mat_frame)
    _put_box(0.032, 0.05, height, -(hw + 0.012), -0.024, 0.0, mat_frame)
    _put_box(0.032, 0.05, height, hw + 0.012, -0.024, 0.0, mat_frame)
    _put_box(0.020, 0.038, height, 0.0, -0.022, 0.0, mat_frame)
    _put_box(width, 0.038, 0.020, 0.0, -0.022, 0.0, mat_frame)

    if mat_box is not None and mat_flower is not None:
        _put_box(width + 0.04, 0.08, 0.07, 0.0, -0.055, -(hh + 0.065), mat_box)
        for bx in (-width * 0.30, 0.0, width * 0.30):
            m = (
                rot_m
                @ Matrix.Translation((bx, -0.058, -(hh + 0.018)))
                @ Matrix.Diagonal((0.034, 0.032, 0.030, 1.0))
            )
            ret = bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.0, matrix=m)
            for v in ret["verts"]:
                for f in v.link_faces:
                    f.material_index = mat_flower
                    f.smooth = False


# ---------------------------------------------------------------------------
# 1. Adult Jelly Bean (jellybean_adult.glb)
# ---------------------------------------------------------------------------

def build_jellybean_adult(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Build the plump, expressive upright Adult Jelly Bean (<= 1,200 tris, <= 45 KB).

    Hierarchy matches `jellybean_larva.glb` for drop-in `BeanView` animation & flavor tinting:
      jellybean_adult (Empty at (0, 0, 0), front facing -Y in Blender -> +Z in Three.js)
        ├── Body        (Mesh: glossy kidney-curved jelly bean body + nubby arms + stubby feet)
        ├── Eyes        (Empty at eye center for blink scaling)
        │    ├── Eye_L  (Mesh: glossy licorice eye + dual white catchlights)
        │    └── Eye_R  (Mesh: glossy licorice eye + dual white catchlights)
        ├── Brows       (Empty at brow center)
        │    ├── Brow_L (Mesh: expressive pill brow)
        │    └── Brow_R (Mesh: expressive pill brow)
        ├── Mouth       (Mesh at mouth center for talk/eat/happy scaling)
        ├── Cheeks      (Mesh: rosy blush cheeks)
        ├── HatSocket   (Empty at top crown — cleanly seats grad_cap.glb & chef_hat.glb!)
        └── HandSocket  (Empty near right nubby hand for tools/accessories)
    """
    root = bpy.data.objects.new("jellybean_adult", None)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 0.25
    root.location = (0.0, 0.0, 0.0)
    collection.objects.link(root)

    # 1. Plump upright classic Jelly Bean body + cute stubby arms & feet (all tinted by flavor)
    bm_body = bmesh.new()

    # Main upright jelly-bean torso (16x12 UV sphere -> 352 tris)
    ret_torso = bmesh.ops.create_uvsphere(bm_body, u_segments=16, v_segments=12, radius=1.0)
    for v in ret_torso["verts"]:
        x, y, z = v.co.x, v.co.y, v.co.z
        t = (z + 1.0) * 0.5  # 0 at bottom, 1 at crown

        # Classic plump upright jelly bean silhouette: generous hips/belly, soft rounded crown
        width_x = 0.255 * (1.03 - 0.11 * t + 0.07 * math.sin(math.pi * t))
        depth_y = 0.232 * (1.02 - 0.08 * t + 0.06 * math.sin(math.pi * t))

        # Signature gentle kidney-bean arch: slight cozy tummy indent in front (-Y) at waist,
        # plump glossy back curve (+Y)
        waist_bell = math.exp(-((t - 0.45) / 0.26) ** 2)
        kidney_y = 0.036 * waist_bell
        if y < 0.0:
            kidney_y += 0.022 * (-y) * waist_bell

        # Keep top crown nicely centered over (0, -0.008) so hats sit symmetrically!
        crown_shift_y = -0.018 * (t ** 2)

        v.co.x = x * width_x
        v.co.y = y * depth_y + kidney_y + crown_shift_y
        v.co.z = 0.42 + z * 0.345

    # Cute stubby round jelly feet planted flush on Z = 0.0 (2 * 64 = 128 tris)
    for sgn in (-1.0, 1.0):
        _add_uvsphere(
            bm_body,
            u_segments=8,
            v_segments=5,
            radius=1.0,
            center_xyz=(sgn * 0.115, -0.025, 0.068),
            scale_xyz=(0.078, 0.112, 0.068),
            mat_idx=0,
            rot_euler=(0.0, 0.0, sgn * math.radians(-10.0)),
            smooth=True,
        )

    # Plump nubby jelly arms angled warmly at sides (2 * 64 = 128 tris)
    for sgn in (-1.0, 1.0):
        _add_uvsphere(
            bm_body,
            u_segments=8,
            v_segments=5,
            radius=1.0,
            center_xyz=(sgn * 0.275, -0.022, 0.355),
            scale_xyz=(0.064, 0.068, 0.105),
            mat_idx=0,
            rot_euler=(math.radians(16.0), sgn * math.radians(24.0), 0.0),
            smooth=True,
        )

    # Normalize body lowest foot vertex strictly to Z = 0.0
    min_z = min(v.co.z for v in bm_body.verts)
    for v in bm_body.verts:
        v.co.z -= min_z
    for f in bm_body.faces:
        f.material_index = 0
        f.smooth = True

    mat_jelly = common.get_or_create_material("jelly_cherry")
    body = common.create_mesh_object("Body", bm_body, collection, material=mat_jelly, smooth=True)
    body.parent = root
    body.location = (0.0, 0.0, 0.0)

    bpy.context.view_layer.update()
    body_max_z = max(v.co.z for v in body.data.vertices)

    def _front_surface(x: float, z: float, push_out: float = 0.0) -> tuple[Vector, Vector]:
        """Raycast from front (-Y) onto Body to seat facial parts flush on the curved bean."""
        hit, loc, normal, _ = body.ray_cast(Vector((x, -1.5, z)), Vector((0.0, 1.0, 0.0)))
        if not hit:
            return Vector((x, -0.22 - push_out, z)), Vector((0.0, -1.0, 0.0))
        return loc + normal * push_out, normal

    mat_eye = common.get_or_create_material("eye_licorice")
    mat_shine = common.get_or_create_material("eye_highlight")
    mat_brow = common.get_or_create_material("brow_licorice")
    mat_cheek = common.get_or_create_material("cheek_blush")

    # 2. Eyes group (Empty parent at eye center so scaling Eyes.y blinks cleanly in Three.js)
    eye_z = body_max_z * 0.675
    eye_x_abs = 0.098
    eye_center_pt, _ = _front_surface(0.0, eye_z, push_out=0.0)

    eyes_empty = bpy.data.objects.new("Eyes", None)
    eyes_empty.empty_display_type = "PLAIN_AXES"
    eyes_empty.empty_display_size = 0.12
    eyes_empty.parent = root
    eyes_empty.location = (0.0, eye_center_pt.y, eye_z)
    collection.objects.link(eyes_empty)

    eye_objects: list[bpy.types.Object] = []
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        eye_pos, eye_norm = _front_surface(sgn * eye_x_abs, eye_z, push_out=0.008)
        bm_eye = bmesh.new()
        # Glossy expressive oval eye (10x6 -> 100 tris)
        _add_uvsphere(
            bm_eye,
            u_segments=10,
            v_segments=6,
            radius=0.056,
            center_xyz=(0.0, 0.0, 0.0),
            scale_xyz=(0.94, 0.50, 1.08),
            mat_idx=0,
            smooth=True,
        )
        # Main upper sparkle catchlight (6x4 -> 36 tris)
        _add_uvsphere(
            bm_eye,
            u_segments=6,
            v_segments=4,
            radius=0.019,
            center_xyz=(0.015, -0.026, 0.020),
            scale_xyz=(1.0, 0.65, 1.0),
            mat_idx=1,
            smooth=True,
        )
        # Secondary lower catchlight (6x3 -> 24 tris)
        _add_uvsphere(
            bm_eye,
            u_segments=6,
            v_segments=3,
            radius=0.009,
            center_xyz=(-0.013, -0.028, -0.017),
            scale_xyz=(1.0, 0.65, 1.0),
            mat_idx=1,
            smooth=True,
        )
        eye_obj = _create_multimat_mesh_object(
            f"Eye_{side}", bm_eye, collection, [mat_eye, mat_shine]
        )
        eye_obj.parent = eyes_empty
        eye_obj.location = eye_pos - Vector(eyes_empty.location)
        yaw = math.atan2(eye_norm.x, -eye_norm.y) * 0.55
        pitch = math.atan2(eye_norm.z, math.hypot(eye_norm.x, eye_norm.y)) * 0.30
        eye_obj.rotation_euler = Euler((pitch, 0.0, yaw), "XYZ")
        eye_objects.append(eye_obj)

    # 3. Brows group (Empty parent + Brow_L, Brow_R)
    brow_z = body_max_z * 0.785
    brow_x_abs = 0.098
    brow_center_pt, _ = _front_surface(0.0, brow_z, push_out=0.010)

    brows_empty = bpy.data.objects.new("Brows", None)
    brows_empty.empty_display_type = "PLAIN_AXES"
    brows_empty.empty_display_size = 0.12
    brows_empty.parent = root
    brows_empty.location = (0.0, brow_center_pt.y, brow_z)
    collection.objects.link(brows_empty)

    brow_objects: list[bpy.types.Object] = []
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        brow_pos, brow_norm = _front_surface(sgn * brow_x_abs, brow_z, push_out=0.010)
        bm_brow = bmesh.new()
        brow_pts = [
            Vector((-0.032, 0.005, -0.005)),
            Vector((-0.010, -0.003, 0.004)),
            Vector((0.010, -0.003, 0.004)),
            Vector((0.032, 0.005, -0.005)),
        ]
        _build_curved_tube(bm_brow, brow_pts, [0.007, 0.012, 0.012, 0.007], tube_segs=5, mat_idx=0, smooth=True)
        brow_obj = _create_multimat_mesh_object(f"Brow_{side}", bm_brow, collection, [mat_brow])
        brow_obj.parent = brows_empty
        brow_obj.location = brow_pos - Vector(brows_empty.location)
        yaw = math.atan2(brow_norm.x, -brow_norm.y) * 0.58
        roll = sgn * math.radians(5.0)
        brow_obj.rotation_euler = Euler((0.0, roll, yaw), "XYZ")
        brow_objects.append(brow_obj)

    # 4. Warm cheerful Mouth (origin at mouth center for expressive scaling)
    mouth_z = body_max_z * 0.555
    mouth_pos, _ = _front_surface(0.0, mouth_z, push_out=0.010)
    bm_mouth = bmesh.new()
    mouth_steps = 5
    mouth_pts: list[Vector] = []
    mouth_rads: list[float] = []
    for s in range(mouth_steps + 1):
        u = -1.0 + 2.0 * (s / mouth_steps)
        mx = u * 0.056
        my = 0.013 * (u * u)
        mz = -0.014 + 0.028 * (u * u)
        mouth_pts.append(Vector((mx, my, mz)))
        taper = math.sqrt(max(0.32, 1.0 - 0.70 * (u * u) ** 2))
        mouth_rads.append(0.0125 * taper)
    _build_curved_tube(bm_mouth, mouth_pts, mouth_rads, tube_segs=5, mat_idx=0, smooth=True)
    mouth_obj = _create_multimat_mesh_object("Mouth", bm_mouth, collection, [mat_eye])
    mouth_obj.parent = root
    mouth_obj.location = mouth_pos

    # 5. Rosy Blush Cheeks (kept separate so flavor PBR tinting preserves blush!)
    cheek_z = body_max_z * 0.585
    cheek_x_abs = 0.148
    bm_cheeks = bmesh.new()
    for sgn in (-1.0, 1.0):
        c_pos, c_norm = _front_surface(sgn * cheek_x_abs, cheek_z, push_out=0.005)
        yaw = math.atan2(c_norm.x, -c_norm.y) * 0.68
        _add_uvsphere(
            bm_cheeks,
            u_segments=8,
            v_segments=4,
            radius=0.038,
            center_xyz=(c_pos.x, c_pos.y, c_pos.z),
            scale_xyz=(1.15, 0.36, 0.72),
            mat_idx=0,
            rot_euler=(0.0, 0.0, yaw),
            smooth=True,
        )
    cheeks_obj = _create_multimat_mesh_object("Cheeks", bm_cheeks, collection, [mat_cheek])
    cheeks_obj.parent = root
    cheeks_obj.location = (0.0, 0.0, 0.0)

    # 6. HatSocket Empty at exact crown apex (raycast straight down from above!)
    #    Ensures `grad_cap.glb` and `chef_hat.glb` seat flush with zero gap or clipping.
    crown_hit, crown_loc, _, _ = body.ray_cast(Vector((0.0, -0.015, 2.0)), Vector((0.0, 0.0, -1.0)))
    crown_pos = crown_loc if crown_hit else Vector((0.0, -0.015, body_max_z))

    hat_socket = bpy.data.objects.new("HatSocket", None)
    hat_socket.empty_display_type = "SPHERE"
    hat_socket.empty_display_size = 0.06
    hat_socket.parent = root
    hat_socket.location = (0.0, crown_pos.y, crown_pos.z - 0.018)
    collection.objects.link(hat_socket)

    # 7. HandSocket Empty at right nubby hand for future accessories/tools/swords
    hand_socket = bpy.data.objects.new("HandSocket", None)
    hand_socket.empty_display_type = "PLAIN_AXES"
    hand_socket.empty_display_size = 0.07
    hand_socket.parent = root
    hand_socket.location = (0.315, -0.065, 0.34)
    collection.objects.link(hand_socket)

    return [
        root,
        body,
        eyes_empty,
        *eye_objects,
        brows_empty,
        *brow_objects,
        mouth_obj,
        cheeks_obj,
        hat_socket,
        hand_socket,
    ]


# ---------------------------------------------------------------------------
# 2. Island Ring 2 Expansion Terrain (island_ring2.glb)
# ---------------------------------------------------------------------------

def _build_ring2_terrain_mesh(collection: bpy.types.Collection) -> bpy.types.Object:
    """Create the watertight annular candy-meadow Ring 2 terrain docking flush to Ring 1.

    Ring 1's flat Z=0 grass plateau ends at `r = RING1_TOP_RADIUS * f(angle, 0.016)`
    across 24 segments (`angle = 2*pi*s / 24`). Ring 2 starts at those exact seam
    vertices and expands outward to `RING2_TOP_RADIUS = 10.15m`, with a sculpted
    gingerbread-wafer cliff whose inner return wall tucks strictly inside Ring 1's
    lower cliff core — guaranteeing zero seam gaps and zero coplanar Z-fighting.
    """
    bm = bmesh.new()
    segs = 24

    # Closed annular profile loop (11 rings): (radius, z, undulation_amp, apply_z_jitter)
    ring_specs: list[tuple[float, float, float, bool]] = [
        (common.RING2_INNER_RADIUS, 0.0, 0.016, False),           # 0: exact Ring 1 top seam
        (common.RING2_PAD_RING_DISTANCE, 0.0, 0.016, False),      # 1: mid flat plateau
        (common.RING2_TOP_RADIUS, 0.0, 0.016, False),             # 2: outer flat plateau edge
        (common.RING2_OUTER_RADIUS - 0.12, -0.09, 0.022, False),  # 3: upper grass bevel
        (common.RING2_OUTER_RADIUS, -0.26, 0.025, False),         # 4: outer rounded grass lip
        (common.RING2_OUTER_RADIUS - 0.16, -0.47, 0.028, True),   # 5: grass overhang underside
        (common.RING2_TOP_RADIUS - 0.20, -0.98, 0.040, True),     # 6: upper biscuit cliff
        (8.95, -1.54, 0.052, True),                               # 7: mid biscuit cliff
        (7.55, -1.96, 0.058, True),                               # 8: lower caramel cliff shelf
        (5.65, -1.58, 0.042, False),                              # 9: inner cliff tuck (inside Ring 1)
        (6.85, -0.78, 0.028, False),                              # 10: inner return wall (inside Ring 1)
    ]

    rings: list[list[bmesh.types.BMVert]] = []
    for r_idx, (radius, z_val, amp, use_jitter) in enumerate(ring_specs):
        ring_verts: list[bmesh.types.BMVert] = []
        for s in range(segs):
            angle = (2.0 * math.pi * s) / segs
            f = _organic_radius_factor(angle, amp=amp)
            z_jitter = 0.0
            if use_jitter:
                z_jitter = 0.060 * math.sin(4.0 * angle + r_idx * 1.1)
            x = radius * f * math.cos(angle)
            y = radius * f * math.sin(angle)
            ring_verts.append(bm.verts.new((x, y, z_val + z_jitter)))
        rings.append(ring_verts)

    band_materials = [
        0,  # 0 -> 1: inner flat grass plateau
        0,  # 1 -> 2: outer flat grass plateau
        1,  # 2 -> 3: upper grass bevel
        1,  # 3 -> 4: outer grass lip
        1,  # 4 -> 5: grass overhang underside
        2,  # 5 -> 6: upper biscuit cliff
        2,  # 6 -> 7: mid biscuit cliff
        3,  # 7 -> 8: caramel lower rock
        3,  # 8 -> 9: caramel underside curving into Ring 1
        3,  # 9 -> 10: inner cliff return wall
        2,  # 10 -> 0: inner collar rising to meet Ring 1 rim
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
    mesh = bpy.data.meshes.new("island_ring2_base")
    bm.to_mesh(mesh)
    bm.free()

    # Keep flat top plateau (slot 0) crisp upward normal so Ring 1 <-> Ring 2 seam has
    # zero dark shading crease; smooth the rounded candy-grass rim (slot 1); facet cliffs.
    for poly in mesh.polygons:
        poly.use_smooth = poly.material_index == 1
    mesh.update()

    obj = bpy.data.objects.new("island_ring2_base", mesh)
    collection.objects.link(obj)
    for mat_name in ("grass_mint", "grass_rim", "cliff_biscuit", "cliff_caramel"):
        obj.data.materials.append(common.get_or_create_material(mat_name))
    return obj


def _build_ring2_shoreline_rocks(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Place charming low-poly shoreline pebbles along Ring 2's outer rim."""
    rocks: list[bpy.types.Object] = []
    # 12 pebbles = 240 tris
    rock_specs = [
        (8.0, 10.26, -0.10, (0.52, 0.38, 0.27), 18.0, "rock_lavender"),
        (15.0, 10.42, -0.19, (0.28, 0.24, 0.17), 55.0, "sand_cream"),
        (54.0, 10.28, -0.11, (0.48, 0.36, 0.25), 102.0, "rock_slate"),
        (98.0, 10.25, -0.10, (0.50, 0.37, 0.26), 34.0, "rock_lavender"),
        (106.0, 10.41, -0.18, (0.26, 0.22, 0.16), 86.0, "sand_cream"),
        (144.0, 10.28, -0.11, (0.48, 0.36, 0.25), 185.0, "rock_slate"),
        (188.0, 10.26, -0.10, (0.50, 0.36, 0.26), 132.0, "sand_cream"),
        (218.0, 10.29, -0.11, (0.52, 0.38, 0.27), 70.0, "rock_lavender"),
        (256.0, 10.26, -0.10, (0.46, 0.34, 0.24), 22.0, "rock_slate"),
        (284.0, 10.42, -0.18, (0.27, 0.22, 0.17), 118.0, "sand_cream"),
        (316.0, 10.28, -0.11, (0.48, 0.35, 0.25), 156.0, "rock_lavender"),
        (348.0, 10.26, -0.10, (0.44, 0.33, 0.24), 48.0, "rock_slate"),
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
            f"_ring2_shore_rock_{idx}",
            bm,
            collection,
            material=common.get_or_create_material(mat_name),
            smooth=False,
        )
        rocks.append(rock_obj)
    return rocks


def _build_ring2_meadow_accents(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Add pastel candy blossoms & grass tufts in 8 outer meadow pockets between Ring 2 pads."""
    accents: list[bpy.types.Object] = []
    flower_colors = [
        "flower_strawberry",
        "flower_lemon",
        "flower_lavender",
        "flower_strawberry",
        "flower_lemon",
        "flower_lavender",
        "flower_strawberry",
        "flower_lemon",
    ]

    # Pockets at 11.25 + i*45 deg — cleanly midway between Ring 2's 22.5-deg spaced pads!
    for i in range(8):
        ang = math.radians(11.25 + i * 45.0)
        fx = 9.62 * math.cos(ang)
        fy = 9.62 * math.sin(ang)

        bm_flower = bmesh.new()
        mat_petal = common.get_or_create_material(flower_colors[i])
        mat_center = common.get_or_create_material("flower_center")
        mat_tuft = common.get_or_create_material("grass_tuft")

        # 2 crisp grass blades framing the candy blossom
        for b_idx in range(2):
            b_ang = ang + math.radians(b_idx * 150.0 + 35.0)
            bx = fx + 0.25 * math.cos(b_ang)
            by = fy + 0.25 * math.sin(b_ang)
            ret = bmesh.ops.create_cone(
                bm_flower,
                cap_ends=True,
                cap_tris=False,
                segments=3,
                radius1=0.072,
                radius2=0.006,
                depth=0.25,
                matrix=(
                    Matrix.Translation((bx, by, 0.115))
                    @ Matrix.Rotation(b_ang, 4, "Z")
                    @ Matrix.Rotation(math.radians(16.0), 4, "Y")
                ),
            )
            for v in ret["verts"]:
                for f in v.link_faces:
                    f.material_index = 2

        # 4 plump candy petals
        for p_idx in range(4):
            p_ang = math.radians(p_idx * 90.0 + i * 19.0)
            px = fx + 0.13 * math.cos(p_ang)
            py = fy + 0.13 * math.sin(p_ang)
            ret = bmesh.ops.create_cone(
                bm_flower,
                cap_ends=True,
                cap_tris=False,
                segments=4,
                radius1=0.082,
                radius2=0.058,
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
            radius1=0.068,
            radius2=0.050,
            depth=0.068,
            matrix=Matrix.Translation((fx, fy, 0.095)),
        )
        for v in ret["verts"]:
            for f in v.link_faces:
                f.material_index = 1

        bmesh.ops.recalc_face_normals(bm_flower, faces=bm_flower.faces)
        mesh = bpy.data.meshes.new(f"_ring2_meadow_accent_{i}")
        bm_flower.to_mesh(mesh)
        bm_flower.free()
        for poly in mesh.polygons:
            poly.use_smooth = poly.material_index in (0, 1)
        mesh.update()

        obj = bpy.data.objects.new(f"_ring2_meadow_accent_{i}", mesh)
        collection.objects.link(obj)
        obj.data.materials.append(mat_petal)
        obj.data.materials.append(mat_center)
        obj.data.materials.append(mat_tuft)
        accents.append(obj)

    return accents


def _create_shared_ring2_plot_pad_mesh() -> bpy.types.Mesh:
    """Create a single reusable plot pad mesh datablock shared by Ring 2's 16 pads.

    Instancing one shared mesh across `plot_pad_19`..`plot_pad_34` keeps the `.glb`
    well under 85 KB while preserving all 16 raycastable child nodes for Three.js.
    """
    bm = bmesh.new()
    segs = 10  # 10 * 5 = 50 tris per pad -> 16 pads = 800 tris!
    r_outer = common.RING0_PAD_RADIUS
    r_inner = common.RING0_PAD_RADIUS - 0.11
    h_rim = 0.032
    h_soil = 0.026

    outer_bot = []
    outer_top = []
    inner_top = []
    for s in range(segs):
        ang = (2.0 * math.pi * s) / segs + math.radians(18.0)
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
    mesh = bpy.data.meshes.new("PlotPadRing2Mesh")
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = False
    mesh.materials.append(common.get_or_create_material("pad_trim"))
    mesh.materials.append(common.get_or_create_material("pad_soil"))
    mesh.update()
    return mesh


def build_island_ring2(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Assemble `island_ring2` and its 16 child plot pads (`plot_pad_19`..`plot_pad_34`)."""
    terrain = _build_ring2_terrain_mesh(collection)
    rocks = _build_ring2_shoreline_rocks(collection)
    accents = _build_ring2_meadow_accents(collection)

    ring2_root = common.join_mesh_objects(
        [terrain, *rocks, *accents],
        name="island_ring2",
        collection=collection,
    )
    common.normalize_terrain_origin(ring2_root)

    shared_pad_mesh = _create_shared_ring2_plot_pad_mesh()
    pads: list[bpy.types.Object] = []
    for pad_name, px, py in common.RING2_PLOT_PADS:
        pad_obj = bpy.data.objects.new(pad_name, shared_pad_mesh)
        collection.objects.link(pad_obj)
        pad_obj.parent = ring2_root
        pad_obj.location = (px, py, common.ISLAND_SURFACE_Z)
        pad_obj.rotation_euler = (0.0, 0.0, 0.0)
        pad_obj.scale = (1.0, 1.0, 1.0)
        pads.append(pad_obj)

    return [ring2_root, *pads]


# ---------------------------------------------------------------------------
# 3. Kitchen Annex (kitchen_annex.glb)
# ---------------------------------------------------------------------------

def build_kitchen_annex(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Build the cozy pastry-chef Kitchen Annex (<= 1,500 tris, <= 65 KB).

    Fits cleanly on a 0.86m plot pad, front facing -Y (Three.js +Z), origin at (0, 0, 0).
    Features a buttercream bakery cottage, mint-tiled pitched roof, striped serving awning,
    serving counter with fresh pie, protruding brick bakery oven with warm glowing hearth,
    tall oven chimney, Dutch door, and miniature chef-hat signboard!
    """
    mat_wall = common.get_or_create_material("kitchen_wall")        # 0
    mat_roof = common.get_or_create_material("kitchen_roof")        # 1
    mat_tile = common.get_or_create_material("kitchen_tile")        # 2
    mat_frosting = common.get_or_create_material("cream_frosting")  # 3
    mat_biscuit = common.get_or_create_material("cliff_biscuit")    # 4
    mat_wood = common.get_or_create_material("wood_wafer")          # 5
    mat_oven = common.get_or_create_material("oven_brick")          # 6
    mat_glow = common.get_or_create_material(
        "oven_glow", emission_hex="#FF9A3C", emission_strength=0.85
    )                                                               # 7
    mat_red = common.get_or_create_material("burger_awning_red")    # 8
    mat_window = common.get_or_create_material(
        "window_glow", emission_hex="#FFE380", emission_strength=0.45
    )                                                               # 9
    mat_copper = common.get_or_create_material("copper_pan")        # 10
    mat_gold = common.get_or_create_material("brass_gold")          # 11

    mats = [
        mat_wall, mat_roof, mat_tile, mat_frosting, mat_biscuit,
        mat_wood, mat_oven, mat_glow, mat_red, mat_window, mat_copper, mat_gold,
    ]
    bm = bmesh.new()

    # 1. Biscuit foundation plinth (Z = 0.0 .. 0.10)
    _add_box(bm, (1.22, 1.02, 0.10), (0.0, 0.0, 0.05), mat_idx=4)

    # 2. Main gable kitchen body (X in [-0.52, 0.52], Y in [-0.44, 0.44], eave 0.76, peak 1.18)
    wx, wy = 0.52, 0.44
    z_bot, z_eave, z_peak = 0.10, 0.76, 1.18
    f_bl = bm.verts.new((-wx, -wy, z_bot))
    f_br = bm.verts.new((wx, -wy, z_bot))
    f_tr = bm.verts.new((wx, -wy, z_eave))
    f_pk = bm.verts.new((0.0, -wy, z_peak))
    f_tl = bm.verts.new((-wx, -wy, z_eave))
    b_bl = bm.verts.new((-wx, wy, z_bot))
    b_br = bm.verts.new((wx, wy, z_bot))
    b_tr = bm.verts.new((wx, wy, z_eave))
    b_pk = bm.verts.new((0.0, wy, z_peak))
    b_tl = bm.verts.new((-wx, wy, z_eave))

    for verts in (
        (f_bl, f_br, f_tr, f_pk, f_tl),
        (b_br, b_bl, b_tl, b_pk, b_tr),
        (b_bl, f_bl, f_tl, b_tl),
        (f_br, b_br, b_tr, f_tr),
        (f_tl, f_pk, b_pk, b_tl),
        (f_pk, f_tr, b_tr, b_pk),
    ):
        f = bm.faces.new(verts)
        f.material_index = 0
        f.smooth = False

    # Pastel mint tile wainscoting band around lower walls & wafer corner trim
    _add_box(bm, (1.07, 0.91, 0.22), (0.0, 0.0, 0.21), mat_idx=2)
    _add_box(bm, (1.09, 0.93, 0.04), (0.0, 0.0, 0.33), mat_idx=3)
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            _add_box(bm, (0.075, 0.075, 0.68), (sx * 0.515, sy * 0.435, 0.44), mat_idx=5)

    # 3. Mint-tiled pitched roof slabs + cream frosting trim
    slope_angle = math.atan2(z_peak - z_eave, wx)
    slope_len = math.hypot(wx + 0.16, (z_peak - z_eave) * ((wx + 0.16) / wx))
    roof_depth = 1.14
    roof_thick = 0.088

    for side_sgn in (-1.0, 1.0):
        mid_x = side_sgn * 0.335
        mid_z = z_peak + 0.042 - 0.335 * math.tan(slope_angle)
        rot_y = side_sgn * slope_angle
        _add_box(bm, (slope_len, roof_depth, roof_thick), (mid_x, 0.0, mid_z), mat_idx=1, rot_euler=(0.0, rot_y, 0.0))
        for fy_sgn in (-1.0, 1.0):
            _add_box(
                bm,
                (slope_len + 0.03, 0.068, roof_thick + 0.03),
                (mid_x, fy_sgn * (roof_depth * 0.5 - 0.014), mid_z + 0.010),
                mat_idx=3,
                rot_euler=(0.0, rot_y, 0.0),
            )
        eave_x = side_sgn * (wx + 0.15)
        eave_z = z_peak + 0.042 - (wx + 0.15) * math.tan(slope_angle)
        _add_box(bm, (0.075, roof_depth + 0.03, 0.08), (eave_x, 0.0, eave_z), mat_idx=3, rot_euler=(0.0, rot_y, 0.0))

    _add_box(bm, (0.10, roof_depth + 0.015, 0.088), (0.0, 0.0, z_peak + 0.056), mat_idx=3)

    # 4. Protruding Brick Bakery Oven & Tall Chimney on right side (+X)
    _add_box(bm, (0.34, 0.48, 0.40), (0.63, 0.05, 0.26), mat_idx=6)
    # Domed brick oven hood seated cleanly below the mint roof eave
    _add_cylinder(
        bm,
        segments=8,
        radius1=0.19,
        radius2=0.12,
        depth=0.17,
        center_xyz=(0.64, 0.05, 0.51),
        mat_idx=6,
        smooth=False,
    )
    # Warm glowing bakery hearth arch facing -Y on front of oven
    _add_box(bm, (0.18, 0.04, 0.18), (0.63, -0.195, 0.29), mat_idx=3)
    _add_box(bm, (0.13, 0.048, 0.13), (0.63, -0.200, 0.28), mat_idx=7)
    # Tall chimney rising cleanly past the mint roof with frosting rim
    _add_box(bm, (0.20, 0.20, 0.88), (0.58, 0.06, 1.06), mat_idx=6)
    _add_box(bm, (0.26, 0.26, 0.068), (0.58, 0.06, 1.52), mat_idx=3)

    # 5. Front Bakery Pass-Through Serving Window + Striped Candy Awning (right-front)
    # Serving opening & warm glowing kitchen interior pane
    _add_box(bm, (0.44, 0.04, 0.32), (0.16, -0.455, 0.50), mat_idx=9)
    _add_box(bm, (0.49, 0.06, 0.036), (0.16, -0.465, 0.67), mat_idx=5)
    # Chunky wooden serving counter sill
    _add_box(bm, (0.52, 0.18, 0.052), (0.16, -0.525, 0.335), mat_idx=5)
    # Freshly baked warm apple pie cooling on the bakery sill!
    _add_cylinder(bm, 8, 0.072, 0.082, 0.040, (0.20, -0.535, 0.380), mat_idx=10, smooth=True)
    _add_uvsphere(bm, 8, 4, 0.068, (0.20, -0.535, 0.398), (1.0, 1.0, 0.42), mat_idx=4, smooth=True)

    # Striped red-and-cream candy awning over the serving counter (5 crisp slats)
    for idx in range(5):
        sx = -0.04 + idx * 0.10
        mi = 8 if idx % 2 == 0 else 3
        _add_box(
            bm,
            (0.098, 0.26, 0.045),
            (sx, -0.56, 0.72),
            mat_idx=mi,
            rot_euler=(math.radians(20.0), 0.0, 0.0),
        )

    # 6. Cozy Dutch Kitchen Door on left-front (-X) + Welcome Step
    _add_box(bm, (0.29, 0.05, 0.52), (-0.28, -0.455, 0.36), mat_idx=5)
    _add_box(bm, (0.20, 0.025, 0.18), (-0.28, -0.478, 0.48), mat_idx=9)
    _add_box(bm, (0.31, 0.055, 0.035), (-0.28, -0.462, 0.36), mat_idx=3)
    _add_uvsphere(bm, 6, 4, 0.024, (-0.18, -0.492, 0.34), (1.0, 0.85, 1.0), mat_idx=11, smooth=True)
    _add_box(bm, (0.36, 0.18, 0.075), (-0.28, -0.55, 0.038), mat_idx=4)

    # 7. Iconic Miniature Chef-Hat Emblem Signboard mounted on the Front Gable!
    _add_box(bm, (0.30, 0.04, 0.22), (0.0, -0.465, 0.96), mat_idx=5)
    _add_cylinder(bm, 8, 0.062, 0.066, 0.055, (0.0, -0.495, 0.94), mat_idx=3, smooth=True)
    for px, pz in ((-0.042, 0.995), (0.0, 1.018), (0.042, 0.995)):
        _add_uvsphere(bm, 6, 4, 0.042, (px, -0.498, pz), (1.0, 0.75, 1.0), mat_idx=3, smooth=True)
    # Decorative hanging copper skillet beside left wall
    _add_cylinder(
        bm, 8, 0.078, 0.078, 0.024, (-0.545, -0.10, 0.56), mat_idx=10,
        rot_euler=(0.0, math.radians(90.0), 0.0), smooth=True,
    )
    _add_box(bm, (0.024, 0.028, 0.11), (-0.545, -0.10, 0.44), mat_idx=10)

    # Side & back cozy kitchen windows
    _add_window_with_box(bm, Vector((-wx, 0.14, 0.52)), math.radians(-90.0), mat_glass=9, mat_frame=3, width=0.22, height=0.22)
    _add_window_with_box(bm, Vector((0.0, wy, 0.52)), math.radians(180.0), mat_glass=9, mat_frame=3, width=0.28, height=0.24)

    kitchen_obj = _create_multimat_mesh_object("kitchen_annex", bm, collection, mats)
    common.normalize_origin_to_base(kitchen_obj, center_xy=False, target_z=0.0)
    return [kitchen_obj]


# ---------------------------------------------------------------------------
# 4. Jelly College Campus Hall (jelly_college.glb)
# ---------------------------------------------------------------------------

def build_jelly_college(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Build the iconic miniature Jelly College Hall with Clock Tower (<= 1,500 tris, <= 65 KB).

    Fits cleanly on a 0.86m plot pad, front facing -Y (Three.js +Z), origin at (0, 0, 0).
    Features coral-brick academic hall, stepped ivory entrance & classical columns,
    royal scholar-plum hipped roof, central clock tower cupola with crisp clock face,
    and golden jelly-bean weathervane finial!
    """
    mat_brick = common.get_or_create_material("college_brick")   # 0
    mat_cream = common.get_or_create_material("college_cream")   # 1
    mat_roof = common.get_or_create_material("college_roof")     # 2
    mat_gold = common.get_or_create_material("brass_gold")       # 3
    mat_window = common.get_or_create_material(
        "window_glow", emission_hex="#FFE380", emission_strength=0.45
    )                                                            # 4
    mat_door = common.get_or_create_material("cottage_door")     # 5
    mat_clock = common.get_or_create_material("clock_face")      # 6
    mat_hand = common.get_or_create_material("eye_licorice")     # 7
    mat_ivy = common.get_or_create_material("canopy_rich")       # 8
    mat_jelly = common.get_or_create_material("jelly_gold")      # 9

    mats = [mat_brick, mat_cream, mat_roof, mat_gold, mat_window, mat_door, mat_clock, mat_hand, mat_ivy, mat_jelly]
    bm = bmesh.new()

    # 1. Stepped Ivory Academic Plinth & Grand Entrance Steps (Z = 0.0 .. 0.14)
    _add_box(bm, (1.28, 0.96, 0.14), (0.0, 0.02, 0.07), mat_idx=1)
    _add_box(bm, (0.58, 0.24, 0.08), (0.0, -0.52, 0.04), mat_idx=1)
    _add_box(bm, (0.48, 0.16, 0.06), (0.0, -0.49, 0.11), mat_idx=1)

    # 2. Coral-Brick Campus Main Hall + Central Risalit Wing
    _add_box(bm, (1.18, 0.84, 0.68), (0.0, 0.02, 0.48), mat_idx=0)
    # Ivory stone cornice & base trim bands
    _add_box(bm, (1.24, 0.90, 0.065), (0.0, 0.02, 0.835), mat_idx=1)
    _add_box(bm, (1.22, 0.88, 0.045), (0.0, 0.02, 0.16), mat_idx=1)

    # Classical Front Portico: 4 fluted ivory columns + triangular pediment!
    for cx in (-0.26, -0.10, 0.10, 0.26):
        _add_cylinder(bm, 8, 0.036, 0.032, 0.56, (cx, -0.48, 0.44), mat_idx=1, smooth=True)
        _add_box(bm, (0.088, 0.088, 0.038), (cx, -0.48, 0.16), mat_idx=1)
        _add_box(bm, (0.088, 0.088, 0.038), (cx, -0.48, 0.72), mat_idx=1)
    # Portico entablature & triangular classical pediment (clean 6-vert wedge)
    _add_box(bm, (0.66, 0.22, 0.065), (0.0, -0.44, 0.765), mat_idx=1)
    pw, pd = 0.34, 0.12
    pz_bot, pz_top = 0.798, 0.985
    pf_l = bm.verts.new((-pw, -0.54, pz_bot))
    pf_r = bm.verts.new((pw, -0.54, pz_bot))
    pf_t = bm.verts.new((0.0, -0.54, pz_top))
    pb_l = bm.verts.new((-pw, -0.54 + pd * 2.0, pz_bot))
    pb_r = bm.verts.new((pw, -0.54 + pd * 2.0, pz_bot))
    pb_t = bm.verts.new((0.0, -0.54 + pd * 2.0, pz_top))
    for verts, mi in (
        ((pf_l, pf_r, pf_t), 1),
        ((pb_r, pb_l, pb_t), 1),
        ((pf_l, pf_t, pb_t, pb_l), 2),
        ((pf_t, pf_r, pb_r, pb_t), 2),
        ((pb_l, pb_r, pf_r, pf_l), 1),
    ):
        f = bm.faces.new(verts)
        f.material_index = mi
        f.smooth = False
    # Brass academic crest medallion centered in the pediment
    _add_cylinder(bm, 8, 0.048, 0.048, 0.026, (0.0, -0.55, 0.865), mat_idx=3, rot_euler=(math.radians(90.0), 0.0, 0.0), smooth=True)

    # Double Wooden Campus Doors recessed under portico
    _add_box(bm, (0.28, 0.05, 0.44), (0.0, -0.405, 0.36), mat_idx=5)
    _add_box(bm, (0.022, 0.06, 0.44), (0.0, -0.415, 0.36), mat_idx=1)
    for sx in (-0.045, 0.045):
        _add_uvsphere(bm, 6, 3, 0.018, (sx, -0.44, 0.34), (1.0, 0.8, 1.0), mat_idx=3, smooth=True)

    # 3. Royal Scholar-Plum Hipped Mansard Roof (4-sided frustum)
    rb_x, rb_y = 0.65, 0.48
    rt_x, rt_y = 0.44, 0.28
    rz0, rz1 = 0.865, 1.15
    rb = [
        bm.verts.new((-rb_x, -rb_y + 0.02, rz0)),
        bm.verts.new((rb_x, -rb_y + 0.02, rz0)),
        bm.verts.new((rb_x, rb_y + 0.02, rz0)),
        bm.verts.new((-rb_x, rb_y + 0.02, rz0)),
    ]
    rt = [
        bm.verts.new((-rt_x, -rt_y + 0.02, rz1)),
        bm.verts.new((rt_x, -rt_y + 0.02, rz1)),
        bm.verts.new((rt_x, rt_y + 0.02, rz1)),
        bm.verts.new((-rt_x, rt_y + 0.02, rz1)),
    ]
    for i in range(4):
        inext = (i + 1) % 4
        f = bm.faces.new((rb[i], rb[inext], rt[inext], rt[i]))
        f.material_index = 2
        f.smooth = False
    f_top = bm.faces.new(tuple(rt))
    f_top.material_index = 2
    f_top.smooth = False
    # Brass roof crest railing trim
    _add_box(bm, (rt_x * 2.0 + 0.03, rt_y * 2.0 + 0.03, 0.035), (0.0, 0.02, rz1 + 0.012), mat_idx=3)

    # 4. Iconic Central Campus Clock Tower & Bell Cupola (Z = 1.15 .. 1.82)
    _add_box(bm, (0.34, 0.34, 0.36), (0.0, 0.02, 1.33), mat_idx=1)
    _add_box(bm, (0.38, 0.38, 0.045), (0.0, 0.02, 1.52), mat_idx=3)
    # Circular clock face + dark licorice clock hands on Front (-Y) and Back (+Y)
    for y_sgn in (-1.0, 1.0):
        cy = 0.02 + y_sgn * 0.178
        _add_cylinder(bm, 10, 0.105, 0.105, 0.025, (0.0, cy, 1.34), mat_idx=3, rot_euler=(math.radians(90.0), 0.0, 0.0), smooth=True)
        _add_cylinder(bm, 10, 0.086, 0.086, 0.030, (0.0, cy + y_sgn * 0.005, 1.34), mat_idx=6, rot_euler=(math.radians(90.0), 0.0, 0.0), smooth=True)
        # Hour hand (up-right) & minute hand (12 o'clock)
        _add_box(bm, (0.015, 0.018, 0.062), (0.0, cy + y_sgn * 0.022, 1.365), mat_idx=7)
        _add_box(bm, (0.052, 0.018, 0.015), (0.022 * (-y_sgn), cy + y_sgn * 0.022, 1.34), mat_idx=7)

    # Royal-plum cupola spire + gleaming golden jelly-bean finial!
    _add_cylinder(bm, 4, 0.25, 0.02, 0.24, (0.0, 0.02, 1.66), mat_idx=2, rot_euler=(0.0, 0.0, math.radians(45.0)), smooth=False)
    _add_cylinder(bm, 6, 0.016, 0.012, 0.09, (0.0, 0.02, 1.80), mat_idx=3, smooth=True)
    _add_uvsphere(bm, 8, 5, 0.052, (0.0, 0.02, 1.86), (0.85, 0.72, 1.20), mat_idx=9, smooth=True)

    # 5. Tall Lecture-Hall Glowing Windows (front wings + sides)
    for sx in (-0.43, 0.43):
        _add_window_with_box(bm, Vector((sx, -0.40, 0.50)), 0.0, mat_glass=4, mat_frame=1, width=0.18, height=0.34)
    _add_window_with_box(bm, Vector((-0.59, 0.02, 0.50)), math.radians(-90.0), mat_glass=4, mat_frame=1, width=0.26, height=0.32)
    _add_window_with_box(bm, Vector((0.59, 0.02, 0.50)), math.radians(90.0), mat_glass=4, mat_frame=1, width=0.26, height=0.32)
    _add_window_with_box(bm, Vector((0.0, 0.44, 0.50)), math.radians(180.0), mat_glass=4, mat_frame=1, width=0.32, height=0.32)

    # 6. Cozy Candy-Ivy Shrub Bushes framing the campus steps
    for sx in (-0.48, 0.48):
        _add_icosphere(bm, 1, 0.115, (sx, -0.46, 0.15), (1.15, 0.95, 0.92), mat_idx=8, smooth=False)
        _add_icosphere(bm, 1, 0.075, (sx + (0.08 if sx > 0 else -0.08), -0.42, 0.12), (1.0, 0.9, 0.85), mat_idx=8, smooth=False)

    college_obj = _create_multimat_mesh_object("jelly_college", bm, collection, mats)
    common.normalize_origin_to_base(college_obj, center_xy=False, target_z=0.0)
    return [college_obj]


# ---------------------------------------------------------------------------
# 5. Villager Cottage (villager_cottage.glb)
# ---------------------------------------------------------------------------

def build_villager_cottage(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Build the cozy pastel lavender & periwinkle Villager Cottage (<= 1,500 tris, <= 65 KB).

    Mirrors `starter_house.glb`'s clean child hierarchy (`FrontDoor` + `DoorstepSocket`)
    while giving recruited villager beans their own charming, distinct cottage silhouette!
    """
    mat_wall = common.get_or_create_material("villager_wall")      # 0
    mat_roof = common.get_or_create_material("villager_roof")      # 1
    mat_frosting = common.get_or_create_material("cream_frosting") # 2
    mat_wood = common.get_or_create_material("wood_wafer")         # 3
    mat_biscuit = common.get_or_create_material("cliff_biscuit")   # 4
    mat_rock = common.get_or_create_material("rock_lavender")      # 5
    mat_window = common.get_or_create_material(
        "window_glow", emission_hex="#FFE380", emission_strength=0.45
    )                                                              # 6
    mat_flower = common.get_or_create_material("flower_lemon")     # 7
    mat_door = common.get_or_create_material("villager_door")      # 8
    mat_gold = common.get_or_create_material("brass_gold")         # 9

    house_mats = [mat_wall, mat_roof, mat_frosting, mat_wood, mat_biscuit, mat_rock, mat_window, mat_flower]
    bm = bmesh.new()

    # 1. Rounded-charm stone foundation plinth (Z = 0.0 .. 0.10)
    _add_box(bm, (1.10, 0.98, 0.10), (0.0, 0.0, 0.05), mat_idx=5)

    # 2. Cozy Lavender-Cream Cottage Body (slightly more compact & tall-gabled than Starter House)
    wx, wy = 0.49, 0.44
    z_bot, z_eave, z_peak = 0.10, 0.72, 1.24
    f_bl = bm.verts.new((-wx, -wy, z_bot))
    f_br = bm.verts.new((wx, -wy, z_bot))
    f_tr = bm.verts.new((wx, -wy, z_eave))
    f_pk = bm.verts.new((0.0, -wy, z_peak))
    f_tl = bm.verts.new((-wx, -wy, z_eave))
    b_bl = bm.verts.new((-wx, wy, z_bot))
    b_br = bm.verts.new((wx, wy, z_bot))
    b_tr = bm.verts.new((wx, wy, z_eave))
    b_pk = bm.verts.new((0.0, wy, z_peak))
    b_tl = bm.verts.new((-wx, wy, z_eave))

    for verts in (
        (f_bl, f_br, f_tr, f_pk, f_tl),
        (b_br, b_bl, b_tl, b_pk, b_tr),
        (b_bl, f_bl, f_tl, b_tl),
        (f_br, b_br, b_tr, f_tr),
        (f_tl, f_pk, b_pk, b_tl),
        (f_pk, f_tr, b_tr, b_pk),
    ):
        f = bm.faces.new(verts)
        f.material_index = 0
        f.smooth = False

    # Corner beams & pastel frosting skirt trim
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            _add_box(bm, (0.075, 0.075, 0.64), (sx * 0.485, sy * 0.435, 0.42), mat_idx=3)
    _add_box(bm, (1.06, 0.94, 0.05), (0.0, 0.0, 0.125), mat_idx=2)

    # 3. Cozy Periwinkle-Sky Pitched Roof with Scalloped Frosting Eaves
    slope_angle = math.atan2(z_peak - z_eave, wx)
    slope_len = math.hypot(wx + 0.15, (z_peak - z_eave) * ((wx + 0.15) / wx))
    roof_depth = 1.14
    roof_thick = 0.090

    for side_sgn in (-1.0, 1.0):
        mid_x = side_sgn * 0.32
        mid_z = z_peak + 0.044 - 0.32 * math.tan(slope_angle)
        rot_y = side_sgn * slope_angle
        _add_box(bm, (slope_len, roof_depth, roof_thick), (mid_x, 0.0, mid_z), mat_idx=1, rot_euler=(0.0, rot_y, 0.0))
        for fy_sgn in (-1.0, 1.0):
            _add_box(
                bm,
                (slope_len + 0.03, 0.070, roof_thick + 0.032),
                (mid_x, fy_sgn * (roof_depth * 0.5 - 0.014), mid_z + 0.012),
                mat_idx=2,
                rot_euler=(0.0, rot_y, 0.0),
            )
        eave_x = side_sgn * (wx + 0.145)
        eave_z = z_peak + 0.044 - (wx + 0.145) * math.tan(slope_angle)
        _add_box(bm, (0.078, roof_depth + 0.03, 0.082), (eave_x, 0.0, eave_z), mat_idx=2, rot_euler=(0.0, rot_y, 0.0))

    _add_box(bm, (0.10, roof_depth + 0.015, 0.090), (0.0, 0.0, z_peak + 0.058), mat_idx=2)

    # 4. Cute Stone Chimney on left roof slope (-X)
    _add_box(bm, (0.20, 0.20, 0.46), (-0.28, 0.12, 1.18), mat_idx=5)
    _add_box(bm, (0.25, 0.25, 0.065), (-0.28, 0.12, 1.42), mat_idx=2)

    # 5. Front Door Surround, Periwinkle Porch Canopy & Biscuit Welcome Step
    _add_box(bm, (0.052, 0.068, 0.50), (-0.185, -0.455, 0.35), mat_idx=2)
    _add_box(bm, (0.052, 0.068, 0.50), (0.185, -0.455, 0.35), mat_idx=2)
    _add_box(bm, (0.43, 0.078, 0.060), (0.0, -0.46, 0.625), mat_idx=2)
    _add_box(bm, (0.52, 0.24, 0.050), (0.0, -0.55, 0.68), mat_idx=1, rot_euler=(math.radians(18.0), 0.0, 0.0))
    _add_box(bm, (0.54, 0.048, 0.060), (0.0, -0.66, 0.64), mat_idx=2)
    _add_box(bm, (0.46, 0.22, 0.075), (0.0, -0.58, 0.038), mat_idx=4)

    # 6. Hearty Round Attic Window in Front Gable
    _add_cylinder(bm, 10, 0.105, 0.105, 0.048, (0.0, -0.455, 0.94), mat_idx=2, rot_euler=(math.radians(90.0), 0.0, 0.0))
    _add_cylinder(bm, 10, 0.075, 0.075, 0.056, (0.0, -0.458, 0.94), mat_idx=6, rot_euler=(math.radians(90.0), 0.0, 0.0))

    # 7. Cozy Side Windows with Lemon Candy Flower Boxes & Back Window
    _add_window_with_box(bm, Vector((-wx, 0.0, 0.43)), math.radians(-90.0), mat_glass=6, mat_frame=3, mat_box=2, mat_flower=7, width=0.22, height=0.23)
    _add_window_with_box(bm, Vector((wx, 0.0, 0.43)), math.radians(90.0), mat_glass=6, mat_frame=3, mat_box=2, mat_flower=7, width=0.22, height=0.23)
    _add_window_with_box(bm, Vector((0.0, wy, 0.43)), math.radians(180.0), mat_glass=6, mat_frame=3, width=0.24, height=0.23)

    cottage_obj = _create_multimat_mesh_object("villager_cottage", bm, collection, house_mats)
    cottage_obj.location = (0.0, 0.0, 0.0)
    cottage_obj.rotation_euler = (0.0, 0.0, 0.0)
    cottage_obj.scale = (1.0, 1.0, 1.0)

    # 8. Distinct Hinged `FrontDoor` child mesh (mint-teal villager door)
    bm_door = bmesh.new()
    _add_box(bm_door, (0.32, 0.046, 0.50), (0.16, 0.0, 0.25), mat_idx=0)
    _add_box(bm_door, (0.22, 0.020, 0.16), (0.16, -0.025, 0.14), mat_idx=1)
    _add_cylinder(bm_door, 8, 0.062, 0.062, 0.030, (0.16, -0.022, 0.35), mat_idx=1, rot_euler=(math.radians(90.0), 0.0, 0.0))
    _add_cylinder(bm_door, 8, 0.044, 0.044, 0.036, (0.16, -0.024, 0.35), mat_idx=2, rot_euler=(math.radians(90.0), 0.0, 0.0))
    _add_uvsphere(bm_door, 8, 5, 0.028, (0.268, -0.040, 0.235), (1.0, 0.85, 1.0), mat_idx=3, smooth=True)

    door_obj = _create_multimat_mesh_object(
        "FrontDoor", bm_door, collection, [mat_door, mat_frosting, mat_window, mat_gold]
    )
    door_obj.parent = cottage_obj
    door_obj.location = (-0.16, -0.465, 0.10)

    doorstep_socket = bpy.data.objects.new("DoorstepSocket", None)
    doorstep_socket.empty_display_type = "PLAIN_AXES"
    doorstep_socket.empty_display_size = 0.16
    doorstep_socket.parent = cottage_obj
    doorstep_socket.location = (0.0, -0.84, 0.0)
    collection.objects.link(doorstep_socket)

    return [cottage_obj, door_obj, doorstep_socket]


# ---------------------------------------------------------------------------
# 6. Wearable Graduation Cap (grad_cap.glb)
# ---------------------------------------------------------------------------

def build_grad_cap(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Build the wearable Jelly College Graduation Cap (<= 400 tris, <= 20 KB).

    Origin `(0, 0, 0)` sits directly on the inside bottom center of the fitted skullcap
    band (extending slightly down to `z = -0.024` around radius `0.145m`) so attaching it
    at local `(0, 0, 0)` to `jellybean_adult`'s `HatSocket` seats it snugly with zero gap!
    """
    mat_plum = common.get_or_create_material("prof_plum")   # 0
    mat_gold = common.get_or_create_material("brass_gold")  # 1

    bm = bmesh.new()

    # 1. Fitted scholar skullcap crown (hugging the Adult Bean's crown radius ~0.145m)
    _add_cylinder(
        bm,
        segments=12,
        radius1=0.148,
        radius2=0.130,
        depth=0.090,
        center_xyz=(0.0, 0.0, 0.021),  # Z spans [-0.024 .. +0.066]
        mat_idx=0,
        smooth=True,
    )
    # Subtle brass-gold academic trim band around skullcap rim
    _add_torus(
        bm,
        major_radius=0.146,
        minor_radius=0.010,
        major_segs=12,
        minor_segs=4,
        center_xyz=(0.0, 0.0, -0.012),
        mat_idx=1,
        smooth=True,
    )

    # 2. Iconic diamond mortarboard top plate (tilted jauntily by 5 deg!)
    board_rot = (math.radians(-5.0), math.radians(3.0), math.radians(45.0))
    _add_box(
        bm,
        (0.34, 0.34, 0.026),
        (0.0, 0.0, 0.072),
        mat_idx=0,
        rot_euler=board_rot,
        smooth=False,
    )

    # 3. Brass center cap button + draped gold graduation tassel riding cleanly above the board!
    _add_cylinder(bm, 8, 0.026, 0.022, 0.022, (0.0, 0.0, 0.094), mat_idx=1, smooth=True)
    tassel_pts = [
        Vector((0.0, 0.0, 0.097)),
        Vector((0.105, -0.040, 0.099)),
        Vector((0.195, -0.072, 0.088)),
        Vector((0.222, -0.082, 0.052)),
        Vector((0.225, -0.084, -0.026)),
    ]
    _build_curved_tube(bm, tassel_pts, [0.008, 0.008, 0.008, 0.008, 0.009], tube_segs=5, mat_idx=1, smooth=True)
    # Tassel fringe bell at tip
    _add_cylinder(bm, 6, 0.024, 0.010, 0.056, (0.226, -0.085, -0.056), mat_idx=1, smooth=False)

    grad_obj = _create_multimat_mesh_object("grad_cap", bm, collection, [mat_plum, mat_gold])
    grad_obj.location = (0.0, 0.0, 0.0)
    grad_obj.rotation_euler = (0.0, 0.0, 0.0)
    grad_obj.scale = (1.0, 1.0, 1.0)
    return [grad_obj]


# ---------------------------------------------------------------------------
# 7. Wearable Chef Hat (chef_hat.glb)
# ---------------------------------------------------------------------------

def build_chef_hat(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Build the plump wearable Kitchen Skills Chef Toque (<= 400 tris, <= 20 KB).

    Shares the EXACT same socket seating contract as `grad_cap.glb` (origin `(0, 0, 0)`,
    snug headband extending down to `z = -0.022` at radius `0.146m`) so swapping between
    `grad_cap.glb` and `chef_hat.glb` on `HatSocket` aligns seamlessly!
    """
    mat_white = common.get_or_create_material("chef_white")  # 0
    mat_band = common.get_or_create_material("chef_band")    # 1

    bm = bmesh.new()

    # 1. Crisp pleated cylindrical headband seated flush on HatSocket (Z = -0.022 .. +0.118)
    _add_cylinder(
        bm,
        segments=12,
        radius1=0.146,
        radius2=0.156,
        depth=0.140,
        center_xyz=(0.0, 0.0, 0.048),
        mat_idx=0,
        smooth=True,
    )
    # Cheerful strawberry-pink chef ribbon trim right above the brow rim
    _add_cylinder(
        bm,
        segments=12,
        radius1=0.150,
        radius2=0.152,
        depth=0.028,
        center_xyz=(0.0, 0.0, 0.002),
        mat_idx=1,
        smooth=True,
    )

    # 2. Iconic plump cloud of 6 pleated toque puffs around the rim + fluffy central crown dome!
    #    6 puffs * 36 tris (6x4 UV spheres) + 1 top dome * 48 tris (8x4) + band 48 + ribbon 48 = 360 tris <= 400!
    for i in range(6):
        ang = math.radians(i * 60.0 + 30.0)
        px = 0.118 * math.cos(ang)
        py = 0.118 * math.sin(ang)
        _add_uvsphere(
            bm,
            u_segments=6,
            v_segments=4,
            radius=0.108,
            center_xyz=(px, py, 0.185),
            scale_xyz=(1.06, 1.06, 0.96),
            mat_idx=0,
            smooth=True,
        )

    _add_uvsphere(
        bm,
        u_segments=8,
        v_segments=4,
        radius=0.145,
        center_xyz=(0.0, 0.0, 0.228),
        scale_xyz=(1.05, 1.05, 0.84),
        mat_idx=0,
        smooth=True,
    )

    chef_obj = _create_multimat_mesh_object("chef_hat", bm, collection, [mat_white, mat_band])
    chef_obj.location = (0.0, 0.0, 0.0)
    chef_obj.rotation_euler = (0.0, 0.0, 0.0)
    chef_obj.scale = (1.0, 1.0, 1.0)
    return [chef_obj]


# ---------------------------------------------------------------------------
# 8. Lee's Multi-Phone Time-Zone Flavor Dial (timezone_dial.glb)
# ---------------------------------------------------------------------------

def build_timezone_dial(collection: bpy.types.Collection) -> list[bpy.types.Object]:
    """Build Lee's comical Multi-Phone Time-Zone Flavor Dial (<= 1,500 tris, <= 65 KB).

    4 tiny glossy smartphones (Tokyo cherry-pink, London royal-blue, New York sunny-gold,
    Honolulu turquoise-mint) mounted around a spinning rotary candy stand!

    Hierarchy (origin at ground-center (0, 0, 0)):
      timezone_dial (Mesh: ornate candy-mint & brass booth pedestal + 4 timezone compass pegs)
        └── DialCarousel (Mesh child pivoted at `(0, 0, 0.44)` so Three.js rotates the
                          4-phone rotary carousel around local Y / Blender Z!)
    """
    mat_base = common.get_or_create_material("dial_base")         # 0
    mat_tray = common.get_or_create_material("dial_tray")         # 1
    mat_gold = common.get_or_create_material("brass_gold")        # 2
    mat_wood = common.get_or_create_material("wood_wafer")        # 3
    mat_tokyo = common.get_or_create_material("phone_tokyo")      # 4
    mat_london = common.get_or_create_material("phone_london")    # 5
    mat_ny = common.get_or_create_material("phone_newyork")       # 6
    mat_honolulu = common.get_or_create_material("phone_honolulu")# 7
    mat_screen = common.get_or_create_material(
        "phone_screen", emission_hex="#9CE6FF", emission_strength=0.55
    )                                                             # 8
    mat_dark = common.get_or_create_material("eye_licorice")      # 9
    mat_clock = common.get_or_create_material("clock_face")       # 10

    # --- 1. Stationary Candy Rotary Pedestal Base (`timezone_dial`) ---
    bm_base = bmesh.new()
    # Wide stepped candy-booth plinth seated strictly at Z = 0.0
    _add_cylinder(bm_base, 12, 0.56, 0.52, 0.08, (0.0, 0.0, 0.04), mat_idx=0, smooth=False)
    _add_cylinder(bm_base, 12, 0.44, 0.40, 0.06, (0.0, 0.0, 0.11), mat_idx=2, smooth=True)
    # Fluted wafer-and-mint pedestal column
    _add_cylinder(bm_base, 10, 0.22, 0.16, 0.24, (0.0, 0.0, 0.26), mat_idx=0, smooth=True)
    _add_cylinder(bm_base, 12, 0.25, 0.24, 0.055, (0.0, 0.0, 0.405), mat_idx=2, smooth=True)

    # 4 directional brass timezone pegs around the lower collar + front crimson pointer arrow
    for i in range(4):
        ang = math.radians(i * 90.0)
        _add_box(
            bm_base,
            (0.058, 0.095, 0.034),
            (0.47 * math.sin(ang), -0.47 * math.cos(ang), 0.095),
            mat_idx=2,
            rot_euler=(0.0, 0.0, ang),
        )
    # Chunky front selection arrow pointing INWARD toward the active front phone (-Y -> +Y)
    _add_cylinder(
        bm_base,
        segments=3,
        radius1=0.065,
        radius2=0.010,
        depth=0.095,
        center_xyz=(0.0, -0.50, 0.135),
        mat_idx=4,
        rot_euler=(math.radians(90.0), 0.0, 0.0),
        smooth=False,
    )

    base_obj = _create_multimat_mesh_object(
        "timezone_dial",
        bm_base,
        collection,
        [mat_base, mat_tray, mat_gold, mat_wood, mat_tokyo],
    )
    common.normalize_origin_to_base(base_obj, center_xy=True, target_z=0.0)

    # --- 2. Spinning `DialCarousel` child mesh holding the 4 tiny smartphones & mini globe ---
    carousel_z = 0.44
    bm_car = bmesh.new()
    car_mats = [mat_tray, mat_gold, mat_wood, mat_tokyo, mat_london, mat_ny, mat_honolulu, mat_screen, mat_dark, mat_clock, mat_base]

    # Rotary cream candy turntable platter + brass rim ring
    _add_cylinder(bm_car, 14, 0.46, 0.44, 0.065, (0.0, 0.0, 0.032), mat_idx=0, smooth=True)
    _add_torus(bm_car, 0.455, 0.022, 14, 4, (0.0, 0.0, 0.055), mat_idx=1, smooth=True)

    # Central brass spire & adorable mini candy globe finial at the heart of the carousel
    _add_cylinder(bm_car, 8, 0.055, 0.038, 0.34, (0.0, 0.0, 0.22), mat_idx=1, smooth=True)
    # Globe sphere + equatorial brass meridian ring
    _add_uvsphere(bm_car, 10, 6, 0.135, (0.0, 0.0, 0.48), (1.0, 1.0, 1.0), mat_idx=10, smooth=True)
    _add_torus(bm_car, 0.162, 0.015, 12, 4, (0.0, 0.0, 0.48), mat_idx=1, rot_euler=(math.radians(90.0), 0.0, math.radians(24.0)), smooth=True)
    _add_uvsphere(bm_car, 6, 4, 0.034, (0.0, 0.0, 0.655), (1.0, 1.0, 1.0), mat_idx=1, smooth=True)

    # 4 Tiny Color-Coded Smartphones arranged at 0, 90, 180, 270 deg (Front = -Y = Tokyo!)
    # (angle_deg, phone_body_mat_idx, hour_hand_angle_deg)
    phone_specs = [
        (0.0, 3, 25.0),     # Tokyo (cherry-pink) facing -Y
        (90.0, 4, 140.0),   # London (royal-blue) facing +X
        (180.0, 5, 225.0),  # New York (sunny-gold) facing +Y
        (270.0, 6, 310.0),  # Honolulu (turquoise-mint) facing -X
    ]

    for ang_deg, body_mi, clock_ang in phone_specs:
        ang = math.radians(ang_deg)
        # Local phone coordinate frame facing outward along radial direction
        rad_dist = 0.275
        px = rad_dist * math.sin(ang)
        py = -rad_dist * math.cos(ang)
        rot_z = ang
        frame = Matrix.Translation((px, py, 0.065)) @ Matrix.Rotation(rot_z, 4, "Z")

        def _put_local_box(
            sx: float, sy: float, sz: float,
            lx: float, ly: float, lz: float,
            mi: int,
            tilt_x_deg: float = 0.0,
            roll_y_deg: float = 0.0,
        ) -> None:
            m = (
                frame
                @ Matrix.Translation((lx, ly, lz))
                @ Euler((math.radians(tilt_x_deg), math.radians(roll_y_deg), 0.0), "XYZ").to_matrix().to_4x4()
                @ Matrix.Diagonal((sx, sy, sz, 1.0))
            )
            ret = bmesh.ops.create_cube(bm_car, size=1.0, matrix=m)
            for v in ret["verts"]:
                for f in v.link_faces:
                    f.material_index = mi
                    f.smooth = False

        # Wooden candy dock cradle resting upright on the platter
        _put_local_box(0.19, 0.11, 0.055, 0.0, 0.0, 0.025, mi=2)
        _put_local_box(0.14, 0.04, 0.16, 0.0, 0.052, 0.11, mi=2, tilt_x_deg=-16.0)

        # Unified tilted smartphone coordinate frame so casing, screen, speaker notch,
        # clock face, hands, and antenna all sit 100% flush in the exact same plane!
        phone_frame = (
            frame
            @ Matrix.Translation((0.0, -0.002, 0.175))
            @ Euler((math.radians(-16.0), 0.0, 0.0), "XYZ").to_matrix().to_4x4()
        )

        def _put_phone_box(
            sx: float, sy: float, sz: float,
            lx: float, ly: float, lz: float,
            mi: int,
            roll_y_deg: float = 0.0,
        ) -> None:
            m = (
                phone_frame
                @ Matrix.Translation((lx, ly, lz))
                @ Matrix.Rotation(math.radians(roll_y_deg), 4, "Y")
                @ Matrix.Diagonal((sx, sy, sz, 1.0))
            )
            ret = bmesh.ops.create_cube(bm_car, size=1.0, matrix=m)
            for v in ret["verts"]:
                for f in v.link_faces:
                    f.material_index = mi
                    f.smooth = False

        # Glossy candy smartphone casing (local thickness Y in [-0.016, +0.016])
        _put_phone_box(0.165, 0.032, 0.275, 0.0, 0.0, 0.0, mi=body_mi)
        # Bright glowing phone screen seated flush on front (-Y) face
        _put_phone_box(0.136, 0.010, 0.225, 0.0, -0.017, 0.002, mi=7)
        # Tiny speaker notch seated directly on the screen face
        _put_phone_box(0.042, 0.008, 0.011, 0.0, -0.022, 0.095, mi=8)

        # Miniature round world-clock widget seated flush on the phone's glowing screen!
        clock_m = (
            phone_frame
            @ Matrix.Translation((0.0, -0.022, 0.005))
            @ Euler((math.radians(90.0), 0.0, 0.0), "XYZ").to_matrix().to_4x4()
        )
        ret_clk = bmesh.ops.create_cone(
            bm_car, cap_ends=True, cap_tris=False, segments=8,
            radius1=0.044, radius2=0.044, depth=0.008, matrix=clock_m,
        )
        for v in ret_clk["verts"]:
            for f in v.link_faces:
                f.material_index = 9
                f.smooth = True

        # Clock hands rotated uniquely per time zone, seated flush on the clock dial!
        _put_phone_box(0.009, 0.007, 0.030, 0.0, -0.027, 0.015, mi=8, roll_y_deg=clock_ang)
        _put_phone_box(0.024, 0.007, 0.009, 0.010, -0.027, 0.005, mi=8)

        # Cute brass antenna nub atop each phone
        _put_phone_box(0.018, 0.018, 0.042, 0.055, 0.0, 0.155, mi=1)

    carousel_obj = _create_multimat_mesh_object("DialCarousel", bm_car, collection, car_mats)
    carousel_obj.parent = base_obj
    carousel_obj.location = (0.0, 0.0, carousel_z)

    return [base_obj, carousel_obj]


# ---------------------------------------------------------------------------
# Verification Helpers (HatSocket Alignment & Ring 0 + Ring 1 + Ring 2 Assembly)
# ---------------------------------------------------------------------------

def _verify_hat_socket_alignment(
    adult_objs: list[bpy.types.Object],
    grad_cap_objs: list[bpy.types.Object],
    chef_hat_objs: list[bpy.types.Object],
) -> dict[str, object]:
    """Verify `grad_cap` and `chef_hat` seat flush on `jellybean_adult`'s `HatSocket`."""
    adult_root = adult_objs[0]
    body_obj = next(o for o in adult_objs if o.name == "Body")
    hat_socket = next(o for o in adult_objs if o.name == "HatSocket")

    bpy.context.view_layer.update()
    body_max_z = max((body_obj.matrix_world @ v.co).z for v in body_obj.data.vertices)
    socket_z = hat_socket.matrix_world.translation.z

    # Check hat local Z spans cleanly across HatSocket (bottom collar slightly below 0, crown above 0)
    grad_bounds = common.get_combined_bounds(grad_cap_objs)
    chef_bounds = common.get_combined_bounds(chef_hat_objs)

    # Bottom rim should tuck ~1.5-3.5 cm below socket origin to hug the curved crown with zero gap
    assert -0.09 <= grad_bounds[0].z <= 0.0, f"grad_cap min_z out of socket range: {grad_bounds[0].z}"
    assert -0.05 <= chef_bounds[0].z <= 0.0, f"chef_hat min_z out of socket range: {chef_bounds[0].z}"
    # Both hats' top crown must sit cleanly above the bean's top apex when parented to HatSocket
    assert socket_z + grad_bounds[1].z > body_max_z + 0.04, "grad_cap does not clear adult crown"
    assert socket_z + chef_bounds[1].z > body_max_z + 0.15, "chef_hat does not clear adult crown"

    # Build temporary side-by-side preview of Adult Bean wearing Grad Cap & Adult Bean wearing Chef Hat!
    verify_coll = common.ensure_collection("_TempHatVerify")

    def _clone_hierarchy(
        src_objs: list[bpy.types.Object],
        offset_x: float,
        hat_src: bpy.types.Object,
        suffix: str,
    ) -> list[bpy.types.Object]:
        mapping: dict[bpy.types.Object, bpy.types.Object] = {}
        clones: list[bpy.types.Object] = []
        for o in src_objs:
            c = o.copy()
            c.name = f"_verify_{o.name}_{suffix}"
            verify_coll.objects.link(c)
            mapping[o] = c
            clones.append(c)
        for o, c in mapping.items():
            if o.parent in mapping:
                c.parent = mapping[o.parent]
                c.matrix_parent_inverse = o.matrix_parent_inverse.copy()
            c.location = o.location.copy()
            c.rotation_euler = o.rotation_euler.copy()
            c.scale = o.scale.copy()
        cloned_root = mapping[src_objs[0]]
        cloned_root.location.x += offset_x

        cloned_socket = mapping[hat_socket]
        hat_clone = hat_src.copy()
        hat_clone.name = f"_verify_{hat_src.name}_{suffix}"
        verify_coll.objects.link(hat_clone)
        hat_clone.parent = cloned_socket
        hat_clone.location = (0.0, 0.0, 0.0)
        hat_clone.rotation_euler = (0.0, 0.0, 0.0)
        hat_clone.scale = (1.0, 1.0, 1.0)
        clones.append(hat_clone)
        return clones

    left_clones = _clone_hierarchy(adult_objs, -0.45, grad_cap_objs[0], "grad")
    right_clones = _clone_hierarchy(adult_objs, 0.45, chef_hat_objs[0], "chef")
    bpy.context.view_layer.update()

    hats_thumb = common.render_icon_png(
        [*left_clones, *right_clones],
        common.THUMBNAIL_DIR / "adult_bean_hats_assembled_thumb.png",
        size=512,
        transparent=False,
        bg_hex="#D7F3FF",
        cam_azimuth_deg=20.0,
        cam_elevation_deg=16.0,
        ortho=False,
        margin=1.22,
        samples=24,
    )

    # Clean up temporary verification clones
    for obj in list(verify_coll.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.context.scene.collection.children.unlink(verify_coll)
    bpy.data.collections.remove(verify_coll)

    return {
        "adult_body_max_z": round(body_max_z, 4),
        "hat_socket_z": round(socket_z, 4),
        "grad_cap_z_span": [round(grad_bounds[0].z, 4), round(grad_bounds[1].z, 4)],
        "chef_hat_z_span": [round(chef_bounds[0].z, 4), round(chef_bounds[1].z, 4)],
        "assembled_thumb": hats_thumb,
    }


def _verify_ring0_ring1_ring2_assembly(ring2_objs: list[bpy.types.Object]) -> dict[str, object]:
    """Build Ring 0 + Ring 1 alongside Ring 2 to verify flush seams & render assembled thumbnails."""
    import build_core_island  # noqa: E402
    import build_space_m4  # noqa: E402

    verify_coll = common.ensure_collection("_TempRing012Verify")
    ring0_objs = build_core_island.build_island_ring0(verify_coll)
    ring1_objs = build_space_m4.build_island_ring1(verify_coll)
    bpy.context.view_layer.update()

    ring1_root = ring1_objs[0]
    ring2_root = ring2_objs[0]

    # Verify Ring 2 inner top-surface seam matches Ring 1 outer top-surface rim (r ≈ 7.25m) with < 0.1mm gap
    r1_outer_seam = [
        Vector((v.co.x, v.co.y, v.co.z))
        for v in ring1_root.data.vertices
        if abs(v.co.z) < 1e-4 and 6.9 < math.hypot(v.co.x, v.co.y) < 7.6
    ]
    r2_inner_seam = [
        Vector((v.co.x, v.co.y, v.co.z))
        for v in ring2_root.data.vertices
        if abs(v.co.z) < 1e-4 and 6.9 < math.hypot(v.co.x, v.co.y) < 7.6
    ]
    assert len(r1_outer_seam) == 24, f"Expected 24 Ring 1 outer seam verts, got {len(r1_outer_seam)}"
    assert len(r2_inner_seam) == 24, f"Expected 24 Ring 2 inner seam verts, got {len(r2_inner_seam)}"

    max_seam_gap = 0.0
    for v2 in r2_inner_seam:
        nearest = min((v2 - v1).length for v1 in r1_outer_seam)
        max_seam_gap = max(max_seam_gap, nearest)
    assert max_seam_gap < 1e-4, f"Ring 1 <-> Ring 2 seam gap too large: {max_seam_gap:.6f}m"

    # Verify ZERO flat-top (slot 0) Ring 2 face centroids sit inside Ring 1's plateau (zero Z-fighting)
    for poly in ring2_root.data.polygons:
        if poly.material_index == 0:
            c = poly.center
            ang = math.atan2(c.y, c.x)
            seam_r = common.RING1_TOP_RADIUS * _organic_radius_factor(ang, amp=0.016)
            assert math.hypot(c.x, c.y) > seam_r, "Found Ring 2 flat-top polygon overlapping inside Ring 1!"

    assembled_thumb = common.render_icon_png(
        [*ring0_objs, *ring1_objs, *ring2_objs],
        common.THUMBNAIL_DIR / "island_ring0_ring1_ring2_assembled_thumb.png",
        size=512,
        transparent=False,
        bg_hex="#BCE8FF",
        cam_azimuth_deg=34.0,
        cam_elevation_deg=26.0,
        ortho=False,
        margin=1.18,
        samples=24,
    )

    seam_closeup_thumb = common.render_icon_png(
        [*ring0_objs, *ring1_objs, *ring2_objs],
        common.THUMBNAIL_DIR / "island_ring1_ring2_seam_closeup_thumb.png",
        size=512,
        transparent=False,
        bg_hex="#BCE8FF",
        cam_azimuth_deg=28.0,
        cam_elevation_deg=24.0,
        ortho=False,
        margin=1.0,
        samples=24,
        center_override=(5.8, -4.2, -0.15),
        extent_override=5.4,
    )

    # Clean up temporary Ring 0 & Ring 1 verification objects so village_m5.blend stays pure
    for obj in list(verify_coll.objects):
        data = obj.data
        bpy.data.objects.remove(obj, do_unlink=True)
        if data is not None and data.users == 0 and isinstance(data, bpy.types.Mesh):
            bpy.data.meshes.remove(data)
    bpy.context.scene.collection.children.unlink(verify_coll)
    bpy.data.collections.remove(verify_coll)

    return {
        "seam_vertex_count": len(r2_inner_seam),
        "max_seam_gap_m": round(max_seam_gap, 6),
        "assembled_thumb": assembled_thumb,
        "seam_closeup_thumb": seam_closeup_thumb,
    }


# ---------------------------------------------------------------------------
# Main Build Entrypoint
# ---------------------------------------------------------------------------

def main() -> dict[str, object]:
    common.ensure_dirs()
    common.reset_scene()

    adult_coll = common.ensure_collection("JellyBeanAdult")
    ring2_coll = common.ensure_collection("IslandRing2")
    kitchen_coll = common.ensure_collection("KitchenAnnex")
    college_coll = common.ensure_collection("JellyCollege")
    cottage_coll = common.ensure_collection("VillagerCottage")
    grad_coll = common.ensure_collection("GradCap")
    chef_coll = common.ensure_collection("ChefHat")
    dial_coll = common.ensure_collection("TimeZoneDial")
    studio_coll = common.ensure_collection("Studio")

    adult_objs = build_jellybean_adult(adult_coll)
    ring2_objs = build_island_ring2(ring2_coll)
    kitchen_objs = build_kitchen_annex(kitchen_coll)
    college_objs = build_jelly_college(college_coll)
    cottage_objs = build_villager_cottage(cottage_coll)
    grad_objs = build_grad_cap(grad_coll)
    chef_objs = build_chef_hat(chef_coll)
    dial_objs = build_timezone_dial(dial_coll)

    common.setup_world_lighting("#D7F3FF", strength=0.68)
    common.setup_studio_lights(studio_coll)

    cam_data = bpy.data.cameras.new("PreviewCamera")
    cam_data.lens = 45.0
    cam_obj = bpy.data.objects.new("PreviewCamera", cam_data)
    cam_obj.location = (14.5, -18.5, 12.2)
    studio_coll.objects.link(cam_obj)
    common.point_camera_at(cam_obj, Vector((0.0, 0.0, -0.45)))
    bpy.context.scene.camera = cam_obj

    # (name, objs, max_tris, max_bytes, icon_cam=(az, el, margin), thumb_cam=(az, el, margin))
    asset_specs = [
        ("jellybean_adult", adult_objs, 1200, 45 * 1024, (18.0, 14.0, 1.24), (20.0, 14.0, 1.32)),
        ("island_ring2", ring2_objs, 2500, 85 * 1024, (32.0, 36.0, 1.22), (34.0, 26.0, 1.22)),
        ("kitchen_annex", kitchen_objs, 1500, 65 * 1024, (28.0, 20.0, 1.24), (30.0, 20.0, 1.32)),
        ("jelly_college", college_objs, 1500, 65 * 1024, (26.0, 20.0, 1.24), (28.0, 20.0, 1.32)),
        ("villager_cottage", cottage_objs, 1500, 65 * 1024, (28.0, 20.0, 1.24), (30.0, 20.0, 1.32)),
        ("grad_cap", grad_objs, 400, 20 * 1024, (24.0, 22.0, 1.28), (26.0, 22.0, 1.38)),
        ("chef_hat", chef_objs, 400, 20 * 1024, (20.0, 16.0, 1.26), (22.0, 16.0, 1.36)),
        ("timezone_dial", dial_objs, 1500, 65 * 1024, (22.0, 22.0, 1.24), (24.0, 22.0, 1.32)),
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

    hat_report = _verify_hat_socket_alignment(adult_objs, grad_objs, chef_objs)
    ring_report = _verify_ring0_ring1_ring2_assembly(ring2_objs)

    # Restore preview scene cleanly for Blender inspection
    common.setup_world_lighting("#D7F3FF", strength=0.68)
    for name, objs, *_ in asset_specs:
        visible = name == "island_ring2"
        for obj in objs:
            obj.hide_viewport = not visible
            obj.hide_render = not visible
    bpy.context.view_layer.objects.active = ring2_objs[0]

    blend_path = common.BLEND_DIR / "village_m5.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    # Assert PR-17 budgets & normalized origins/scales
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
        "hat_socket_alignment": hat_report,
        "ring0_ring1_ring2_assembly": ring_report,
    }


if __name__ == "__main__":
    summary = main()
    print(summary)
