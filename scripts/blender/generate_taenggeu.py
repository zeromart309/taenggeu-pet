"""Generate workshop assets and studio PNGs with Blender 5.2.

Run: /opt/homebrew/bin/blender -b -t 10 --python-exit-code 1 -P scripts/blender/generate_taenggeu.py
Pass -- --models-only to skip rendering or -- --character-only to skip the mouse.
Blender uses -Y forward. glTF exports +Z forward, +Y up.
"""

import json
from math import acos, asin, atan2, cos, pi, sin, sqrt
from pathlib import Path
import struct
import subprocess
import sys
from shutil import copyfile
from tempfile import TemporaryDirectory

import bpy
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import normal
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from calibrate_reference import (CALIBRATION, REGULAR_LANDMARKS, emoticon_profile,
                                 model_point, regular_point)


ROOT = Path(__file__).resolve().parents[2]
MODELS = ROOT / "assets/models"
RENDERS = ROOT / "assets/concept/renders"
REGULAR_BOTTOM = (381-352)/328
REGULAR_HEIGHT = 381/328
DEPTH = 0.95
RINGS = 22
SIDES = 48
HEAD = (0.0, 0.0, REGULAR_HEIGHT)
TRIANGLE_LIMITS = {
    "taenggeu-fresh": 22000,
    "taenggeu-baked-egg": 34000, "taenggeu-baked-naked": 22000,
    "yellow-jagged-shell": 8000, "polka-dot-cap": 8000, "round-sunglasses": 6000,
    "sauna-yangmeori": 8000, "winter-collar": 8000, "winter-glasses": 8000, "patchwork-egg": 8000,
    "music-headphones": 8000,
    "taenggeu-mouse": 7500,
}
EXPRESSIONS = ("Idle", "Closed", "Happy", "Cozy", "Surprised", "Shy", "Grumpy", "Heart", "BrokenHeart", "Sad", "Focused", "Thirsty", "Gulp")
PALETTE = {
    "fresh": ("FEFCF8", "FBE7AA", "130F0E"),
    "baked": ("DDA36D", "B06424", "522A17"),
}


def rgb(hex_color):
    values = [int(hex_color[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
                 for v in values)


def image(name, pixels, color_space="sRGB"):
    h, w, _ = pixels.shape
    img = bpy.data.images.new(name, width=w, height=h, alpha=True)
    img.colorspace_settings.name = color_space
    img.pixels.foreach_set(np.ascontiguousarray(pixels, dtype=np.float32).ravel())
    img.pack()
    return img


def normal_tile():
    rng = np.random.default_rng(2708)
    height = rng.normal(size=(256, 256))
    height = (height + np.roll(height, 1, 0) + np.roll(height, 1, 1)) / 3
    x = (np.roll(height, 1, 1) - np.roll(height, -1, 1)) * 0.18
    y = (np.roll(height, 1, 0) - np.roll(height, -1, 0)) * 0.18
    length = np.sqrt(1 + x*x + y*y)
    return image("Fine plush pile normal", np.stack(
        (0.5 + x/length/2, 0.5 + y/length/2, 0.5 + 0.5/length, np.ones_like(x)), -1),
        "Non-Color")


def material(name, hex_color, roughness, normal=None, color_map=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader.inputs["Base Color"].default_value = (*rgb(hex_color), 1)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Specular IOR Level"].default_value = 0.27
    if color_map:
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = color_map
        links.new(tex.outputs["Color"], shader.inputs["Base Color"])
    if normal:
        shader.inputs["Sheen Weight"].default_value = 0.19
        shader.inputs["Sheen Roughness"].default_value = 0.8
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = normal
        uv = nodes.new("ShaderNodeUVMap")
        uv.uv_map = "PileUV"
        links.new(uv.outputs["UV"], tex.inputs["Vector"])
        mapping = nodes.new("ShaderNodeNormalMap")
        mapping.uv_map = "PileUV"
        mapping.inputs["Strength"].default_value = 0.63
        links.new(tex.outputs["Color"], mapping.inputs["Color"])
        links.new(mapping.outputs["Normal"], shader.inputs["Normal"])
    return mat


def empty(name, parent=None, location=(0, 0, 0)):
    ob = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(ob)
    ob.parent = parent
    ob.location = location
    return ob


def mesh(name, vertices, faces, mat, parent, uv_rows=None):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    ob = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(ob)
    ob.parent = parent
    data.materials.append(mat)
    for face in data.polygons:
        face.use_smooth = True
    if uv_rows:
        for key, times in (("SurfaceUV", 1), ("PileUV", 5)):
            layer = data.uv_layers.new(name=key)
            for i, uv in enumerate(uv_rows):
                layer.data[i].uv = (uv[0] * times, uv[1] * times)
        data.uv_layers.active_index = 0
    return ob


def ring_mesh(name, rows, mat, parent, reverse=False):
    width = len(rows[0])
    height = len(rows)
    faces, uvs = [], []
    for r in range(height - 1):
        for c in range(width):
            d = (c + 1) % width
            face = (r*width+c, r*width+d, (r+1)*width+d, (r+1)*width+c)
            uv = ((c/width, r/(height-1)), ((c+1)/width, r/(height-1)),
                  ((c+1)/width, (r+1)/(height-1)), (c/width, (r+1)/(height-1)))
            faces.append(face[::-1] if reverse else face)
            uvs.extend(uv[::-1] if reverse else uv)
    return mesh(name, [v for row in rows for v in row], faces, mat, parent, uvs)


def smooth(ob):
    sub = ob.modifiers.new("Smooth plush silhouette", "SUBSURF")
    sub.levels = 1
    sub.render_levels = 1


def thickness(ob, amount, bevel_width):
    shell = ob.modifiers.new("Padded shell backing", "SOLIDIFY")
    shell.thickness = amount
    shell.offset = -1
    shell.use_even_offset = True
    bevel = ob.modifiers.new("Rounded shell lip", "BEVEL")
    bevel.width = bevel_width
    bevel.segments = 2


REGULAR_PROFILE = emoticon_profile()


def radius(t):
    profile = REGULAR_PROFILE
    return np.sqrt(np.interp(t, profile[:,0], profile[:,1]))


def body_point(t, a, offset=0):
    r = radius(t)
    bottom, height = (REGULAR_BOTTOM, REGULAR_HEIGHT)
    z = bottom+(height-bottom)*t
    return ((r+offset)*sin(a), -(r*DEPTH+offset)*cos(a), z)


def toast_texture():
    # Sample the same longitude and latitude coordinates used by the body UV.
    grid = np.arange(768)/768
    angle = 2*pi*grid[None,:]
    t = (1-np.cos(pi*grid[:,None]))/2
    r = radius(t)
    x, forward = r*np.sin(angle), np.cos(angle)
    y = -r*DEPTH*forward
    z = REGULAR_BOTTOM+(REGULAR_HEIGHT-REGULAR_BOTTOM)*t
    front = np.clip((.14-y)/.45,0,1)
    f = np.clip(.21+.42*(1-front)+.3*np.abs(z-.75)+.07*np.cos(8*x+4*z)*np.sin(9*y-5*z),0,1)
    pale = np.array((.96,.68,.41))
    toasted = np.array((.76,.47,.23))
    tint = pale+(toasted-pale)*f[...,None]
    lenses = np.zeros_like(x)
    for key in ("left_tanline", "right_tanline"):
        cx, cz = regular_point(REGULAR_LANDMARKS[key])
        delta = np.sqrt(((x-cx)/.107)**2 + ((z-cz)/.102)**2)
        lenses = np.maximum(lenses, np.clip((1-delta)*20,0,1))
    bridge = np.clip((1-((x+.015)/.050)**4-((z-.997)/.018)**2)*5,0,1)
    imprint = np.maximum(lenses,bridge)*np.clip((forward-.08)/.17,0,1)*.56
    tint += (np.array((1.0,.84,.60))-tint)*imprint[...,None]
    return image("Toasted plush with eyewear tan line", np.dstack((tint,np.ones_like(x))))


def body(parent, mat, rings=RINGS, sides=SIDES):
    angles = [2*pi*i/sides for i in range(sides)]
    latitudes = [(1 - cos(pi*i/rings))/2 for i in range(1, rings)]
    height = REGULAR_HEIGHT
    rows = [[body_point(t, a) for a in angles] for t in latitudes]
    rows.insert(0, [body_point(0, 0)] * sides)
    rows.append([(0, 0, height)] * sides)
    ob = ring_mesh("BodyMesh", rows, mat, parent)
    # Weld both poles while retaining the per-corner UVs.
    weld = ob.modifiers.new("Closed poles", "WELD")
    weld.merge_threshold = 0.00001
    smooth(ob)
    return ob


def patchwork():
    v, u = np.mgrid[0:512, 0:1024]
    x = ((u+512)%1024-512) + 5*np.sin(v/90)
    panel = np.floor((x+35)/70).astype(int)
    colors = np.array([[205,163,136], [185,40,74], [49,43,44],
                       [128,179,195], [91,37,49]], dtype=float)[panel%5]
    plaid = (panel%5 != 0)
    colors[plaid & ((u%32 < 6) | (v%70 < 10))] *= .64
    colors[plaid & ((u%32 == 9) | (v%70 < 2))] += 28
    seam = (x+35)%70
    colors[seam < 2] *= .45
    colors[(abs(seam-4)<1.3) & (v%28<16)] = [237,207,178]
    return image("Tartan panels", np.dstack((np.clip(colors/255,0,1), np.ones_like(x))))


def patchwork_egg(root, pile):
    skirt(root, material("Patchwork", "FFFFFF", .96, pile, patchwork()), patch=True)
    thread = material("Caramel thread", "B58060", .91)
    # Embroidered highlight on the right of the doll's forehead.
    for start, end, width in ((0, .15, .005), (.2, .76, .006), (.85, 1, .012)):
        points = [(.174+.136*t-.026*t*t, -.003, 1.024-.166*t)
                  for t in np.linspace(start, end, 8)]
        tube("Highlight stitch", points, [width]*8, .68, thread, root, surface=front)


def collar(root, pile):
    # Letter To Myself outfit, relative to Anchor_HeadTop.
    for lapel in (False, True):
        rows = []
        for v in np.linspace(0,1,9):
            row = []
            for a in np.linspace(-pi,pi,96,endpoint=False):
                angle = abs(a)
                top = .465
                low = .294 + .135*max(0,1-angle/.34)
                if lapel:
                    low = .46 - .092*max(0,1-abs(angle-.48)/.48)
                z = low+(top-low)*v
                t = (z-REGULAR_BOTTOM)/(REGULAR_HEIGHT-REGULAR_BOTTOM)
                x,y,_ = body_point(t,a,.032+.025*(1-v)+.01*lapel)
                row.append((x,y,z-HEAD[2]))
            rows.append(row)
        fabric = material("Snow lapels" if lapel else "Navy cape",
                          "DBEDFC" if lapel else "243661", .94, pile)
        ob = ring_mesh("Collar" if lapel else "Cape", rows, fabric, root)
        solid = ob.modifiers.new("Hem", "SOLIDIFY")
        solid.thickness = .005


def skirt(parent, mat, baked=False, patch=False):
    angles = [2*pi*i/96 for i in range(96)]
    stops = (0, .017, .055, .13, .26, .41, .58, .75, .88, .95, .985, 1)
    bottom, height = (REGULAR_BOTTOM, REGULAR_HEIGHT)
    profile_angles = (0, .55, 1.16, 1.57, 2.04, 2.62, pi)
    profile_height = (.285,.350,.290,.405,.293,.353,.279)
    if patch:
        profile_height = (.357,.433,.358,.447,.355,.409,.337)
    rows = []
    for v in stops:
        row = []
        for a in angles:
            z = np.interp(min(a, 2*pi-a), profile_angles, profile_height)
            edge = (z-bottom)/(height-bottom)
            t = edge*v
            flare = .002*abs(sin(a))**6*v**5
            x, y, z = body_point(t, a, .004*sqrt(v)+.007*sin(pi*v)+flare)
            row.append((x, y, z - 0.004*(1-v)))
        rows.append(row)
    ob = ring_mesh("CaramelShell" if baked else "YellowJaggedShell", rows, mat, parent)
    weld = ob.modifiers.new("Closed sitting base", "WELD")
    weld.merge_threshold = 0.00001
    thickness(ob, 0.014, 0.004)
    return ob


def oval(name, xyz, scale, mat, parent, twist=0, foot=False, trim=False):
    segments, rings = (28, 14) if foot else ((16, 9) if trim else (24, 12))
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings, location=xyz)
    ob = bpy.context.object
    ob.name = name
    ob.parent = parent
    if foot:
        for vertex in ob.data.vertices:
            vertex.co.z *= abs(vertex.co.z)**-.19 if abs(vertex.co.z) > 1e-5 else 1
    ob.scale = scale
    ob.rotation_euler.z = twist
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    ob.data.materials.append(mat)
    for f in ob.data.polygons:
        f.use_smooth = True
    uv = ob.data.uv_layers[0]
    pile = ob.data.uv_layers.new(name="PileUV")
    for dest, src in zip(pile.data, uv.data):
        dest.uv = 2*src.uv
    return ob


def front(x, z):
    bottom, height = (REGULAR_BOTTOM, REGULAR_HEIGHT)
    r = radius((z-bottom)/(height-bottom))
    return -DEPTH*sqrt(max(0, r*r-x*x))


# Preserve the calibrated height while moving the anchor with the crown.
BRIDGE = (0.0, front(0, 1.016)-.082, 1.016)


def bezier_path(segments, steps=7):
    for p, q, r, s in segments:
        for i in range(steps):
            t = i/steps
            w = 1-t
            yield tuple(w**3*a + 3*w*w*t*b + 3*w*t*t*c + t**3*d
                        for a, b, c, d in zip(p, q, r, s))


def appliqué(name, outline, center, parent, mat, face_front, depth_scale=1):
    # Low domed embroidery with a control loop buried in the plush.
    cx, cz = center
    rows = []
    for scale, depth in ((1, -0.003), (1, 0.002), (0.92, 0.008), (0.69, 0.011),
                         (0.31, 0.012), (0.001, 0.012)):
        row = []
        for x, z in outline:
            x, z = cx+(x-cx)*scale, cz+(z-cz)*scale
            row.append((x, face_front(x, z)-depth*depth_scale, z))
        rows.append(row)
    return closed_rings(name, rows, mat, parent)


def tube(name, points, radii, depth_ratio, mat, parent, closed=False, sides=12, surface=None):
    rows = []
    for i, p in enumerate(points):
        prev = points[(i-1) % len(points)] if closed or i else points[0]
        nxt = points[(i+1) % len(points)] if closed or i < len(points)-1 else points[-1]
        tangent = Vector((nxt[0]-prev[0], 0, nxt[2]-prev[2])).normalized()
        normal = Vector((-tangent.z, 0, tangent.x))
        row = []
        for j in range(sides):
            a = 2*pi*j/sides
            q = Vector(p) + float(radii[i])*(cos(a)*normal + Vector((0, sin(a)*depth_ratio, 0)))
            if surface is not None:
                q.y += surface(q.x, q.z)
            row.append(tuple(q))
        rows.append(row)
    if not closed:
        return closed_rings(name, rows, mat, parent)
    rows.append(rows[0])
    ob = ring_mesh(name, rows, mat, parent, reverse=True)
    weld = ob.modifiers.new("Closed joins", "WELD")
    weld.merge_threshold = 0.00001
    return ob


def face(parent, mat, blush, tongue, skin):
    bpy.context.view_layer.update()
    surface = BVHTree.FromObject(skin, bpy.context.evaluated_depsgraph_get())

    def face_front(x, z):
        hit, _, _, _ = surface.ray_cast(Vector((x,-1,z)), Vector((0,1,0)))
        return hit.y if hit is not None else front(x, z)

    idle, closed, happy, cozy, surprised, shy, grumpy, heart, broken, sad, focused, thirsty, gulp = (
        empty("Expr_"+name, parent) for name in EXPRESSIONS)
    for group in (closed, happy, cozy, surprised, shy, grumpy, heart, broken, sad, focused, thirsty, gulp):
        group["hiddenByDefault"] = True

    def stroke(name, profile, width, group):
        points = [(x, face_front(x,z)-.002, z) for x,z in profile]
        radii = [width] * len(points)
        radii[0] *= .35
        radii[-1] *= .35
        return tube(name, points, radii, .60, mat, group, sides=8)

    def stitch(name, profile, width, group, loop=False):
        # Project the entire cross-section, including its buried edges, onto the plush.
        points = [(x, -.002, z) for x,z in profile]
        radii = [width] * len(points)
        if not loop:
            points[0] = (points[0][0], .002, points[0][2])
            points[-1] = (points[-1][0], .002, points[-1][2])
            radii[0] *= .25
            radii[-1] *= .25
        tube(name, points, radii, .63, mat, group, closed=loop, sides=6, surface=face_front)

    def patch(name, cx, cz, width, height, depth, material, group, sides=14):
        rows = []
        for scale, lift in ((1, -.003), (1, depth*.65), (.70, depth), (.001, depth)):
            rows.append([(x, face_front(x,z)-lift, z)
                         for i in range(sides)
                         for a in [i*2*pi/sides]
                         for x,z in [(cx+scale*width*cos(a), cz+scale*height*sin(a))]])
        return closed_rings(name, rows, material, group)

    def point(name):
        return regular_point(REGULAR_LANDMARKS[name])
    outline = list(bezier_path((
        ((-.039, .009), (-.037, .029), (-.019, .044), (.003, .044)),
        ((.003, .044), (.014, .044), (.019, .044), (.025, .047)),
        ((.025, .047), (.033, .050), (.041, .065), (.046, .061)),
        ((.046, .061), (.051, .058), (.043, .045), (.039, .036)),
        ((.039, .036), (.036, .030), (.047, .020), (.044, .002)),
        ((.044, .002), (.041, -.024), (.018, -.042), (-.002, -.04)),
        ((-.002, -.04), (-.032, -.037), (-.046, -.013), (-.039, .009)),
    ), steps=5))
    crescent = ((-.047,-.006), (-.027,.039), (.008,.039), (.033,.003))
    cozy_eye = [*bezier_path((crescent,), steps=11), crescent[-1]]
    # Thin, surface-projected felt inlays keep the extra faces within the GLB budget.
    rose = material("Rose felt", "F84165", .82)
    tear = material("Tear rim", "72CBFA", .42)
    glint = material("Tear glint", "FFFFFF", .32)

    def inlay(name, contour, color, group, lift=.007):
        vertices = [(x, face_front(x,z)-lift, z) for x,z in contour]
        indices = list(range(len(vertices)))
        if sum(x*v-u*y for (x,y),(u,v) in zip(contour, contour[1:]+contour[:1])) < 0:
            indices.reverse()
        n = len(vertices)
        vertices.extend((x, face_front(x,z)+.002, z) for x,z in contour)
        faces = [indices, [i+n for i in reversed(indices)]]
        faces.extend((j,i,i+n,j+n) for i,j in zip(indices, indices[1:]+indices[:1]))
        ob = mesh(name, vertices, faces, color, group)
        for polygon in ob.data.polygons:
            polygon.use_smooth = False

    lobe = list(bezier_path((
        ((0,.026), (.020,.065), (.062,.049), (.058,.013)),
        ((.058,.013), (.056,-.014), (.019,-.038), (0,-.054)),
    ), steps=8)) + [(0,-.054)]
    pupil = material("Focused black felt", "130F0E", .84)
    starlight = material("Focused starlight", "FFF7D6", .52)
    star = [(0,.036), (.010,.010), (.033,0), (.010,-.010),
            (0,-.036), (-.010,-.010), (-.033,0), (-.010,.010)]
    for sign, label in ((-1, "EyeLeft"), (1, "EyeRight")):
        cx, z = point("left_eye" if sign < 0 else "right_eye")
        xs, zs = (.94, .96)
        appliqué(label, [(cx+sign*x*xs, z+h*zs) for x,h in outline],
                 (cx, z), idle, mat, face_front)
        # Pinched > < eyes, mirrored toward the little drinking mouth.
        squeeze = ((.032,.039), (-.044,.008), (-.044,-.008),
                   (.032,-.039), (.043,-.020), (-.004,0))
        inlay("Gulp"+label, [(cx+sign*x,z+y) for x,y in squeeze], mat, gulp)
        # Heavy, outward-drooping lids.
        lid = ((-.036,.015), (-.016,.016), (.014,.006), (.045,.004),
               (.032,-.009), (.022,-.012), (.018,-.026), (.005,-.035),
               (-.015,-.033), (-.029,-.021))
        inlay("ThirstyLid"+label, [(cx+sign*x,z+y) for x,y in lid], mat, thirsty)
        # Keep both layers on the same blink and gaze pivot.
        eye = empty("Focused"+label, focused)
        inlay("FocusedPupil"+label[3:], [(cx+.052*cos(a), z+.054*sin(a))
                                        for a in np.arange(16)*pi/8], pupil, eye)
        inlay("FocusedStar"+label[3:], [(cx+x, z+y) for x,y in star], starlight, eye, .012)
        arc = [(-.048,.020), (-.039,.011), (-.030,.015), (-.023,.001),
               (-.012,-.010), (0,-.014), (.014,-.010), (.026,0), (.037,.016)]
        squint = [(-.045,.031), (-.032,.022), (-.014,.013), (.004,.004),
                  (.018,-.003), (.008,-.007), (-.012,-.013), (-.030,-.020)]
        for group, name, coordinates in ((closed, "Lid", arc), (happy, "Squint", squint)):
            stroke(name+label, [(cx-sign*x*xs, z+h*zs) for x,h in coordinates], .010, group)
        # In these profiles, positive horizontal offsets run toward the nose.
        for group, name, coordinates, width in (
            (cozy, "Crescent", cozy_eye, .0125),
            (shy, "Droop", ((-.047,-.019), (-.036,-.014), (-.024,-.006),
                           (-.010,.006), (.004,.013), (.018,.009), (.030,-.005)), .012),
            (grumpy, "Scowl", ((-.042,.028), (-.031,.020), (-.018,.012),
                              (-.005,.003), (.010,-.004), (.025,-.007), (.035,-.004)), .017),
        ):
            stitch(name+label, [(cx-sign*x, z+h) for x,h in coordinates], width, group)
        patch("Round"+label, cx, z+.002, .030, .035, .009, mat, surprised, sides=12)
        inlay("Heart"+label, [(cx+x,z+y) for x,y in lobe] +
              [(cx-x,z+y) for x,y in lobe[-2:0:-1]], rose, heart)
        for half, side in ((-1,"Left"), (1,"Right")):
            edge = [(cx+half*(x+.007), z+y) for x,y in lobe]
            edge.extend((cx+half*.007+x,z+y) for x,y in
                        ((.010,-.013), (-.009,-.005), (.007,.013)))
            inlay("Broken"+label+side, edge, rose, broken)

        def eye_detail(name, points, color, lift):
            inlay(name+label, [(cx+sign*x,z+y) for x,y in points], color, sad, lift)

        eye_detail("Downcast", list(bezier_path((
            ((-.038,.036), (-.015,.032), (.017,.013), (.049,.017)),
            ((.049,.017), (.041,.008), (.039,.008), (.039,-.004)),
            ((.039,-.004), (.035,-.055), (-.059,-.048), (-.038,.036)),
        ), steps=8)), mat, .007)
        eye_detail("Tears", list(bezier_path((
            ((-.032,-.022), (-.014,-.012), (.024,-.010), (.037,-.016)),
            ((.037,-.016), (.031,-.045), (-.021,-.046), (-.032,-.022)),
        ), steps=7)), tear, .012)
        for name, x, y, r in (("Catchlight",-.017,.009,.010), ("Dew",.014,-.024,.006)):
            eye_detail(name, [(x+r*cos(a),y+r*sin(a)) for a in np.arange(10)*pi/5], glint, .015)
        cheek = patch("CheekBlush"+label[3:], cx+sign*.077, z-.121, .051, .028, .003, blush, parent)
        cheek["hiddenByDefault"] = True
    # A compact embroidered W with a shallow central peak and pill-shaped tips.
    knots = (
        ((-.073, .691), (-.063, .679), (-.058, .667), (-.047, .668)),
        ((-.047, .668), (-.033, .668), (-.014, .694), (-.002, .695)),
        ((-.002, .695), (.008, .696), (.027, .674), (.044, .67)),
        ((.044, .67), (.056, .667), (.063, .678), (.074, .689)),
    )
    cx, cz = point("mouth_center")
    profile = [(cx+x*1.12, cz+(z-.683)*1.24)
               for x,z in [*bezier_path(knots, steps=5), knots[-1][-1]]]
    points = [(x, face_front(x,z)-0.005, z) for x,z in profile]
    stitch("FocusedMouth", [(cx+x*1.12, cz+(z-.683)*1.24)
                            for x,z in [*bezier_path(knots, steps=2), knots[-1][-1]]], .0145, focused)
    for group in (idle, closed):
        suffix = "" if group == idle else "Relaxed"
        tube(suffix+"OmegaSmile", points, [0.0145]*len(points), 0.60, mat, group, sides=8)
        for label, (x, z) in zip(("Left", "Right"), (profile[0], profile[-1])):
            patch(suffix+"SmileTip"+label, x, z, .0135, .0135, .014, mat, group, sides=8)
    inlay("GulpMouth", [(cx+.033*cos(a), cz-.006+.038*sin(a))
                        for a in np.arange(12)*pi/6], mat, gulp)
    inlay("ThirstyMouth", [(cx+.063*cos(a), cz-.009+.038*sin(a))
                           for a in np.arange(16)*pi/8], mat, thirsty)
    pink = material("Petal pink tongue", "FF8099", .88)
    inlay("ThirstyTongue", [(cx+x, cz+y) for x,y in (
        (-.032,-.023), (-.019,-.015), (0,-.013), (.019,-.015), (.032,-.023),
        (.030,-.050), (.021,-.064), (.010,-.070), (-.010,-.070), (-.021,-.064),
        (-.030,-.050))], pink, thirsty, .013)
    patch("HappyMouth", cx, cz-.012, .073, .054, .006, mat, happy)
    patch("HappyTongue", cx, cz-.037, .038, .017, .009, tongue, happy)
    stitch("CozySmile", [(cx+x, cz+z-.683)
                         for x,z in [*bezier_path(knots, steps=5), knots[-1][-1]]], .014, cozy)
    stitch("SurprisedMouth", [(cx+.023*cos(a), cz-.010+.028*sin(a))
                              for a in np.arange(16)*pi/8], .010, surprised, loop=True)
    stitch("ShyMouth", [(cx+x, cz+z) for x,z in (
        (-.050,-.014), (-.037,-.008), (-.023,.000), (-.010,.014), (0,.018),
        (.010,.012), (.023,-.002), (.037,-.010), (.049,-.005))], .011, shy)
    stitch("GrumpyPout", [(cx+x, cz+z) for x,z in (
        (-.058,-.016), (-.045,-.009), (-.031,.010), (-.023,.013), (-.014,.005),
        (0,-.008), (.014,.005), (.023,.013), (.031,.010), (.045,-.009), (.058,-.016))],
        .012, grumpy)
    stitch("HeartOmega", profile, .0145, heart)
    stitch("BrokenPout", [(cx+x,cz+y) for x,y in (
        (-.064,-.009), (-.051,-.006), (-.030,.009), (0,-.003),
        (.030,.009), (.051,-.006), (.064,-.009))], .013, broken)
    stitch("SadPout", [(cx+x,cz+y) for x,y in (
        (-.049,-.015), (-.038,-.011), (-.019,.003), (0,.009),
        (.019,.003), (.038,-.011), (.049,-.015))], .013, sad)
    x, z = point("mole")
    oval("SignatureMole", (x,face_front(x,z)-.003,z), (.009,.006,.0095), mat, parent, trim=True)


def render_expression(root, expression="Idle", blush=False):
    for ob in root.children_recursive:
        if ob.name.startswith("Expr_"):
            for detail in ob.children_recursive:
                detail.hide_render = ob.name != "Expr_"+expression
        elif ob.name.startswith("CheekBlush"):
            ob.hide_render = not blush


def hood_coordinates(u, v):
    """Parameterize the baked doll's cracked-shell bonnet around its face opening."""
    angle = 2*pi*u
    cx, cz = sin(angle), cos(angle)
    ax = .573*cx
    az = 0.205 + (0.416 if cz > 0 else 0.525)*cz
    # Subtle offset and three rounded cracks in the lower edge.
    lower = max(0.0, -cz)**5
    az -= lower * (0.015*cos(9*angle) + 0.005)
    opening = sqrt(ax*ax + az*az)
    colatitude = np.arcsin(opening)
    theta = colatitude + (pi - colatitude)*v
    x_dir = ax/opening * np.sin(theta)
    z_dir = az/opening * np.sin(theta)
    y_dir = -np.cos(theta)
    t = (1+z_dir)/2
    r = radius(t)/np.sqrt(np.maximum(1e-9, 1-z_dir*z_dir))
    padding = 0.024 + 0.006*np.sin(pi*v)
    bottom, height = (REGULAR_BOTTOM, REGULAR_HEIGHT)
    return ((r+padding)*x_dir, (r*DEPTH+padding)*y_dir,
            bottom+(height-bottom)*t+padding*z_dir)


def hood_texture():
    # Place the dots in physical 3D space, then rasterize them into the bonnet UVs.
    side = 640
    coords = np.arange(side)/side
    xz = np.array([hood_coordinates(u, coords) for u in coords]).transpose(1, 2, 0)
    closest = np.full((side, side), 9.0)
    for count, distance, shift in ((12,.07,.22), (15,.22,.64), (14,.37,.17),
                                   (12,.52,.70), (9,.67,.25), (6,.81,.70), (3,.93,.30)):
        for dot in range(count):
            location = hood_coordinates((dot+shift)/count, distance)
            squared = sum((grid-axis)**2 for grid, axis in zip(xz, location))
            closest = np.minimum(closest, squared)
    mask = np.clip((.034-np.sqrt(closest))/.004, 0, 1)
    base = np.array((0.945, 0.808, 0.548))
    dot = np.array((0.989, 0.946, 0.836))
    colors = base + (dot-base)*mask[...,None]
    return image("Cream polka dots", np.dstack((colors, np.ones_like(mask))))


def cap(parent, mat, trim, origin, costume=False):
    steps = 22 if costume else 24
    bands = [i/steps for i in range(steps+1)]
    rows = [[tuple(p-o for p,o in zip(hood_coordinates(i/64, v), origin))
             for i in range(64)] for v in bands]
    ob = ring_mesh("PolkaDotBonnet", rows, mat, parent)
    # Trim the lower hem so the baked body and its caramel skirt stay visible.
    model = bmesh.new()
    model.from_mesh(ob.data)

    def hem_offset(vertex):
        angle = atan2(vertex.co.x+origin[0], -(vertex.co.y+origin[1]))
        return .108*sin(angle)**2 + .016*cos(angle) - .009*cos(6*angle)

    for vertex in model.verts:
        vertex.co.z -= hem_offset(vertex)
    hem = .345
    bmesh.ops.bisect_plane(model, geom=[*model.verts, *model.edges, *model.faces],
                           dist=0.00001, plane_co=(0, 0, hem-origin[2]),
                           plane_no=(0,0,1), clear_inner=True)
    for vertex in model.verts:
        vertex.co.z += hem_offset(vertex)
    model.to_mesh(ob.data)
    model.free()
    weld = ob.modifiers.new("Closed rear", "WELD")
    weld.merge_threshold = 0.00001
    thickness(ob, 0.017, 0.005)
    if costume:
        return ob
    # The official hood closes with two short folded fabric ends.
    for sign, name in ((-1,"Left"), (1,"Right")):
        x, z = .038*sign, hem+.010
        bow = oval("BonnetFold"+name, (x-origin[0], front(x,z)-.025-origin[1],
                                      z-origin[2]), (.048,.019,.024), trim, parent, trim=True)
        bow.rotation_euler.y = .32*sign
    oval("BonnetKnot", (-origin[0],front(0,hem+.016)-.036-origin[1],hem+.016-origin[2]),
         (.024,.018,.024), trim, parent, trim=True)
    return ob


def winter_glasses(parent, weekend=False):
    # PINGU outfit 04 sits over the eyes, unlike the brow-mounted sunglasses.
    # Bake all fitting into the meshes so the exported root stays at identity.
    frame = material("WinterFrame", "201E26", .27)
    lens = material("WinterLens", "C4E5F7", .18)
    lens.node_tree.nodes.get("Principled BSDF").inputs["Alpha"].default_value = .12
    if weekend:
        frame = material("Rose frame", "F069A0", .3)
        lens = material("Candy lenses", "FF82BD", .2)
        lens.node_tree.nodes.get("Principled BSDF").inputs["Alpha"].default_value = .48
    half_height = .051 if weekend else .085
    ox, oy, oz = BRIDGE
    cy = -.489-oy
    centers = []
    for side, name, key in ((-1,"Left","left_eye"), (1,"Right","right_eye")):
        x, z = regular_point(REGULAR_LANDMARKS[key])
        cx, cz = x-ox, z+.046-oz
        centers.append((cx-side*.113, cy-.026, cz+.024))
        rim = [(cx+.113*cos(a), cy+side*.026*cos(a), cz+half_height*sin(a))
               for a in np.linspace(0, 2*pi, 48, endpoint=False)]
        tube("OvalFrame"+name, rim, [.010]*len(rim), .85, frame, parent, closed=True)
        oval("ClearLens"+name, (cx,cy,cz), (.119,.005,half_height), lens, parent,
             side*atan2(.026,.113))
        hinge = (cx+side*.119, cy+.028, cz+.025)
        oval("Hinge"+name, hinge, (.022,.016,.019), frame, parent)
        tip_x, tip_z = side*.444, .649
        tip = (tip_x-ox, front(tip_x,tip_z)-.031-oy, tip_z-oz)
        arm = [*bezier_path(((hinge, (side*.39,cy+.09,cz+.025),
                              (side*.45,cy+.21,cz+.024), tip),), 16), tip]
        tube("Temple"+name, arm, [.011]*len(arm), .95, frame, parent)
    bridge = [tuple((1-t)*a+t*b for a,b in zip(*centers)) for t in np.linspace(0,1,6)]
    tube("NoseBridge", bridge, [.011]*len(bridge), .85, frame, parent)


def glasses(parent, materials, origin, bonnet=None):
    frame, lenses = materials
    ox, oy, oz = origin
    lens_y = oy + .012
    bonnet_surface = None
    if bonnet is not None:
        bpy.context.view_layer.update()
        bonnet_surface = BVHTree.FromObject(bonnet, bpy.context.evaluated_depsgraph_get())
        lens_y -= .018
    lens_shift = lens_y+.362
    for side, name in ((-1,"Left"), (1,"Right")):
        variant = "baked"
        key = "left_lens" if side < 0 else "right_lens"
        x, z = model_point(variant, CALIBRATION[variant]["landmarks"][key])
        z = origin[2]+(z-BRIDGE[2])
        cx, cz = x-ox, z-oz
        cy = lens_y-oy
        loop = [(cx+.134*cos(a), cy+side*.040*cos(a), cz+.111*sin(a))
                for a in [2*pi*j/44 for j in range(44)]]
        tube("RoundFrame"+name, loop, [.016]*len(loop), .78, frame, parent, closed=True)
        oval("SmokeLens"+name, (cx,cy+.004,cz), (.131,.013,.109), lenses, parent,
             side*atan2(.040,.134))
        outer = cx + side*.149
        oval("Hinge"+name, (outer,cy+.043,cz+.025), (.020,.028,.020),
             frame, parent, -side*.34)
        hinge = (outer, cy+.047, cz+.025)
        tip_z = origin[2]+(.984-BRIDGE[2])
        tip_x = side*.229
        tip_y = front(tip_x, tip_z)-.013
        endpoint = (tip_x-ox, tip_y-oy, tip_z-oz)
        middle = ((hinge[0]+endpoint[0])/2, (hinge[1]+endpoint[1])/2, cz+.027)
        arm = [*bezier_path(((hinge, (hinge[0], hinge[1]+.035, hinge[2]),
                              middle, endpoint),), 10), endpoint]
        if bonnet_surface is not None:
            for index, (x,y,z) in enumerate(arm):
                hit, _, _, _ = bonnet_surface.ray_cast(
                    Vector((x+ox,-1,z+oz-HEAD[2])), Vector((0,1,0)))
                if hit is not None:
                    arm[index] = (x, min(y, hit.y-oy-.017), z)
        tube("Temple"+name, arm, [.015]*len(arm), .80, frame, parent)
    bridge = [(x-ox, -.401+lens_shift-oy,
               (1.033-BRIDGE[2]+0.007*(1-(x/.045)**2)))
              for x in np.linspace(-.045,.027,12)]
    tube("NoseBridge", bridge, [.015]*len(bridge), .85, frame, parent)


def towel(parent, terry, fold, kerchief=False):
    height = REGULAR_HEIGHT
    # Fit to the evaluated subdivision surface as well as the digitized profile.
    probe = body(parent, terry)
    bpy.context.view_layer.update()
    surface = BVHTree.FromObject(probe, bpy.context.evaluated_depsgraph_get())
    bpy.data.objects.remove(probe, do_unlink=True)
    angles = [2*pi*i/72 for i in range(72)]
    # The front hem sweeps down towards both rolls and stays above the lashes.
    def hem(a):
        return .735 + .082*max(0, cos(a))**3 - .017*sin(a)*max(0, cos(a))

    def cloth_point(a, v, outside, lift=0):
        t = 1-(1-hem(a))*cos(pi*v/2)
        p = Vector(body_point(t, a))
        radial = Vector((sin(a), -cos(a), 0))
        hit, normal, _, _ = surface.ray_cast(p+.08*radial, -radial, .17)
        if hit is None:
            hit, normal, _, _ = surface.ray_cast(Vector((0,0,height+.05)),
                                                   Vector((0,0,-1)))
        depth = .0024
        if outside:
            depth = .022 + .014*sin(pi*v/2) + .003*cos(8*a)*sin(pi*v)
        return tuple(hit+normal*(depth+lift)-Vector((0,0,height)))

    bands = (0,.065,.15,.27,.4,.53,.65,.76,.85,.92,.965,.99,1)
    rows = [[cloth_point(a, v, True) for a in angles] for v in bands]
    rows += [[cloth_point(a, v, False) for a in angles] for v in reversed(bands)]
    rows.append(rows[0])
    wrap = ring_mesh("CrossedTerryWrap", rows, terry, parent)
    weld = wrap.modifiers.new("Closed crown and hem", "WELD")
    weld.merge_threshold = .00001

    if kerchief:
        band = [cloth_point(a, .025, True, .004) for a in angles]
        tube("Ribbon", band, [.014]*len(band), 1, fold, parent, closed=True)
        for sign in (-1,1):
            end = oval("Ribbon end", (sign*.122,.471,-.335), (.151,.026,.032),
                       fold, parent, trim=True)
            end.rotation_euler.y = sign*.45
        oval("Ribbon knot", (0,.447,-.277), (.044,.043,.043), fold, parent, trim=True)
        return

    def forehead_fold(name, start, end, lower, upper, lift, material):
        vertices, faces, uvs = [], [], []
        section = ((0,-.006), (.08,.012), (.25,.031), (.5,.028), (.77,.012), (1,-.006))
        width = len(section)
        for i in range(35):
            u = i/34
            a = start+(end-start)*u
            taper = min(1,u*8,(1-u)*8)
            edge = lower*(1-u)+upper*u+.085*sin(pi*u)
            for v, d in section:
                vertices.append(cloth_point(a, edge+v*.32, True, (d+lift)*taper-.004))
            if i:
                for j in range(width-1):
                    start_index = (i-1)*width+j
                    faces.append((start_index,start_index+width,start_index+width+1,start_index+1))
                    uvs.extend((((i-1)/34,j/5),(u,j/5),(u,(j+1)/5),((i-1)/34,(j+1)/5)))
        ob = mesh(name, vertices, faces, material, parent, uvs)
        backing = ob.modifiers.new("Closed fold backing", "SOLIDIFY")
        backing.thickness = .001
        backing.offset = -1

    # Tuck the rising end under the continuous fold that crosses the forehead.
    forehead_fold("TuckedForeheadFold", -1.14, .34, .046, .46, 0, fold)
    forehead_fold("CrossingForeheadFold", -1.03, 1.19, .59, .045, .014, terry)

    for side, label in ((-1,"Left"), (1,"Right")):
        t, a = .812, side*1.05
        x, y, z = body_point(t, a)
        cx, cy, cz = x+side*.042, y-.064, z-height+.013
        bun = oval("TowelRoll"+label, (cx,cy,cz), (.117,.077,.117),
                   terry, parent, trim=True)
        for vert in bun.data.vertices:
            p = vert.co+Vector((cx,cy,cz+height))
            # Shape the hidden back of the roll around the dome.
            hit, normal, _, _ = surface.find_nearest(p)
            clearance = (p-hit).dot(normal)
            if clearance < .006:
                vert.co += normal*(.006-clearance)
        points, radii = [], []
        for u in np.linspace(0, 1, 44):
            angle = 3.65*pi*u-.7
            r = .091*(1-u)+.012*u
            x, z = cx+side*r*cos(angle), cz+r*sin(angle)
            y = cy-.077*sqrt(1-(r/.118)**2)
            points.append((x,y-.004,z))
            radii.append(.020*(.45+.55*min(1,u*13,(1-u)*14)))
        tube("RolledTerrySpiral"+label, points, radii, .64, fold, parent)


def character(variant, materials):
    baked = variant.startswith("baked")
    finish = "baked" if baked else "fresh"
    root = empty("TaenggeuRoot")
    group = empty("BodyGroup", root)
    skin = body(group, materials[finish])
    shell = skirt(empty("Slot_Shell", group), materials[finish+"Shell"], baked)
    bpy.context.view_layer.update()
    shell_mesh = shell.evaluated_get(bpy.context.evaluated_depsgraph_get())
    root["sitDrop"] = float(min(v.co.z for v in shell_mesh.data.vertices))
    face(empty("Slot_Face", group), materials[finish+"Thread"],
         materials["blush"], materials["tongue"], skin)
    head = empty("Anchor_HeadTop", group, HEAD)
    bridge = empty("Anchor_EyeBridge", group, BRIDGE)
    foot_material = materials["bakedFoot"] if baked else materials["fresh"]
    for side, label in ((-1, "Left"), (1, "Right")):
        foot_x, foot_z, foot_w, foot_depth = (.159,.071,.162,.153)
        oval("Foot"+label, (side*foot_x,-.014,foot_z), (foot_w,foot_depth,foot_z),
             foot_material, root, side*.05, foot=True)
        x, y, z, width, depth = (.166,-.246,.064,.145,.104)
        sit_foot = oval("SitFoot"+label, (side*x,y,z), (width,depth,z+.012),
                        foot_material, root, side*.05, trim=True)
        for vertex in sit_foot.data.vertices:
            vertex.co.z = max(-z, vertex.co.z)
        sit_foot["hiddenByDefault"] = True
    if variant == "baked":
        bonnet = cap(head, materials["cap"], materials["capTrim"], HEAD)
        glasses(bridge, materials["glasses"], BRIDGE, bonnet=bonnet)
    return root


def verify_closed_meshes(root):
    """Ignore UV seam splits while checking the geometry of each mesh."""
    for ob in root.children_recursive:
        if ob.type != "MESH":
            continue
        bm = bmesh.new()
        try:
            bm.from_mesh(ob.data)
            bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=.000002)
            assert all(edge.is_manifold for edge in bm.edges), ob.name
            assert all(vertex.is_manifold for vertex in bm.verts), ob.name
        finally:
            bm.free()


def export(root, path):
    bpy.ops.object.select_all(action="DESELECT")
    root.select_set(True)
    for ob in root.children_recursive:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = root
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", use_selection=True,
                             export_apply=True, export_extras=True, export_animations=False,
                             export_vertex_color="ACTIVE")
    raw = path.read_bytes()
    size, = struct.unpack_from("<I", raw, 12)
    gltf = json.loads(raw[20:20+size])
    count = sum(gltf["accessors"][p["indices"]]["count"]//3
                for m in gltf["meshes"] for p in m["primitives"])
    assert count <= TRIANGLE_LIMITS[path.stem], f"{path.name} exceeds budget: {count:,}"
    assert len({node["name"] for node in gltf["nodes"]}) == len(gltf["nodes"])
    names = {node["name"]: node for node in gltf["nodes"]}
    assert not any(name.startswith(("Paw", "Anchor_HeldItem")) for name in names)
    if path.stem.startswith("taenggeu-") and path.stem != "taenggeu-mouse":
        def children(name):
            return {gltf["nodes"][index]["name"] for index in names[name]["children"]}

        assert {"BodyGroup", "FootLeft", "FootRight", "SitFootLeft", "SitFootRight"} == children("TaenggeuRoot")
        assert names["TaenggeuRoot"]["extras"]["sitDrop"] == root["sitDrop"]
        assert all(names[name]["extras"]["hiddenByDefault"] is True
                   for name in ("SitFootLeft", "SitFootRight"))
        assert {"BodyMesh", "Slot_Shell", "Slot_Face", "Anchor_HeadTop",
                "Anchor_EyeBridge"} == children("BodyGroup")
        assert children("Slot_Shell") <= {"YellowJaggedShell", "CaramelShell"}
        assert children("Slot_Face") == {
            *("Expr_"+name for name in EXPRESSIONS), "SignatureMole",
            "CheekBlushLeft", "CheekBlushRight",
        }
        assert not names["Expr_Idle"].get("extras", {}).get("hiddenByDefault", False)
        assert all(names["Expr_"+name]["extras"]["hiddenByDefault"] is True
                   and children("Expr_"+name) for name in EXPRESSIONS[1:])
    if "sauna" in path.stem:
        assert any("normalTexture" in mat for mat in gltf["materials"])
    print(f"VERIFIED {path.relative_to(ROOT)} {count:,} triangles", flush=True)


def aim(ob, target):
    ob.rotation_euler = (Vector(target)-ob.location).to_track_quat("-Z", "Y").to_euler()


def studio():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 900
    scene.render.resolution_y = 900
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.exposure = 0.46
    scene.world = bpy.data.worlds.new("Studio ambient")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.48,0.53,0.61,1)
    bg.inputs["Strength"].default_value = 0.28
    bpy.ops.mesh.primitive_plane_add(size=200, location=(0,0,-.001))
    floor = bpy.context.object
    floor.data.materials.append(material("Warm gray seamless", "B5AB9E", .84))
    bpy.ops.object.camera_add()
    camera = bpy.context.object
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 1.48
    scene.camera = camera
    for name, location, energy, size in (
        ("Key softbox", (-3,-4,5), 360, 4),
        ("Fill softbox", (3,-2,2.7), 105, 3),
        ("Rim softbox", (1,3,4), 300, 3),
        ("Rear fill", (-3,2,2.1), 80, 3),
    ):
        lamp = bpy.data.lights.new(name, "AREA")
        lamp.energy, lamp.shape, lamp.size = energy, "DISK", size
        ob = bpy.data.objects.new(name, lamp)
        bpy.context.collection.objects.link(ob)
        ob.location = location
        aim(ob, (0, 0, .65))
    return scene, camera, floor


def render(scene, camera, name, azimuth, rise, directory=RENDERS, target=(0,0,.555)):
    angle = azimuth*pi/180
    camera.location = (target[0]+4*sin(angle), target[1]-4*cos(angle), target[2]+rise)
    aim(camera, target)
    scene.render.filepath = str(directory / (name+".png"))
    bpy.ops.render.render(write_still=True)


def remove_tree(root):
    for ob in [*reversed(root.children_recursive), root]:
        bpy.data.objects.remove(ob, do_unlink=True)


def mount(path, parent=None):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    root, = [ob for ob in bpy.data.objects if ob not in before and ob.parent is None]
    verify_closed_meshes(root)
    root.parent = parent
    assert root.matrix_basis.is_identity
    return root


def mount_part(name, parent=None):
    return mount(MODELS / "parts" / (name+".glb"), parent)


def verify_floor(*objects):
    for ob in objects:
        floor = min((ob.matrix_world @ vertex.co).z for vertex in ob.data.vertices)
        assert abs(floor) < .00001, f"{ob.name} floor contact: {floor}"


def render_posture(root, sitting=False):
    children = {ob.name: ob for ob in root.children}
    children["BodyGroup"].location.z = -root["sitDrop"] if sitting else 0
    for side in ("Left", "Right"):
        children["Foot"+side].hide_render = sitting
        children["SitFoot"+side].hide_render = not sitting


def verify_postures(root):
    children = {ob.name: ob for ob in root.children}
    bpy.context.view_layer.update()
    verify_floor(children["FootLeft"], children["FootRight"])
    render_posture(root, sitting=True)
    bpy.context.view_layer.update()
    group = children["BodyGroup"]
    shell, = next(ob for ob in group.children if ob.name == "Slot_Shell").children
    body_mesh = next(ob for ob in group.children if ob.name == "BodyMesh")
    left, right = children["SitFootLeft"], children["SitFootRight"]
    verify_floor(shell, left, right)
    assert min(vertex.z for vertex in world_mesh(body_mesh)[0]) >= -0.00001
    shell_vertices, shell_faces = world_mesh(shell)
    shell_tree = BVHTree.FromPolygons(shell_vertices, shell_faces)
    for foot in (left, right):
        vertices, faces = world_mesh(foot)
        foot_tree = BVHTree.FromPolygons(vertices, faces)
        toe = min(vertices, key=lambda vertex: vertex.y)
        hit, _, _, _ = shell_tree.ray_cast(toe-Vector((0, 1, 0)), Vector((0, 1, 0)))
        assert hit is not None and hit.y > toe.y, f"{foot.name} toe is buried in the lower shell"
        # The back of each foot tucks into the shell. Intersecting faces
        # must cross at the seam without sharing a plane.
        contacts = shell_tree.overlap(foot_tree)
        assert contacts, f"{foot.name} has lost contact with the shell"
        for shell_index, foot_index in contacts:
            shell_face = [shell_vertices[i] for i in shell_faces[shell_index]]
            foot_face = [vertices[i] for i in faces[foot_index]]
            shell_normal = normal(shell_face)
            coplanar = (abs(shell_normal.dot(normal(foot_face))) > .99999 and
                        all(abs((p-shell_face[0]).dot(shell_normal)) < .00001 for p in foot_face))
            assert not coplanar, f"{foot.name} has coplanar contact with the shell"
    print(f"SITTING {root.name}: drop {root['sitDrop']:.8f}, "
          "shell and feet grounded, toes forward with no coplanar seam", flush=True)
    render_posture(root)


def world_mesh(ob):
    return ([ob.matrix_world @ vertex.co for vertex in ob.data.vertices],
            [tuple(poly.vertices) for poly in ob.data.polygons])


def verify_fit(part, body, face, shell, tolerance, bonnet=None):
    bpy.context.view_layer.update()
    skin = BVHTree.FromPolygons(*world_mesh(body))
    details = [BVHTree.FromPolygons(*world_mesh(ob))
               for slot in (face, shell)
               for ob in slot.children_recursive if ob.type == "MESH"]
    contact = [skin]
    if bonnet is not None:
        bonnet_tree = BVHTree.FromPolygons(*world_mesh(bonnet))
        details.append(bonnet_tree)
        contact.append(bonnet_tree)
    distance = float("inf")
    for ob in part.children_recursive:
        vertices, faces = world_mesh(ob)
        tree = BVHTree.FromPolygons(vertices, faces)
        assert not skin.overlap(tree), f"{part.name} clips {ob.name} into egg"
        assert not any(detail.overlap(tree) for detail in details), f"{part.name} clips the face, shell or bonnet"
        distance = min(distance, min(surface.find_nearest(vertex)[3] for surface in contact for vertex in vertices))
    assert distance < tolerance, f"{part.name} has lost surface contact: {distance}"
    print(f"FIT {part.name}: clearance {distance:.5f}, no skin, face or shell intersections",
          flush=True)


def closed_rings(name, rows, mat, parent):
    ob = ring_mesh(name, rows, mat, parent)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    vertices = list(bm.verts)
    width = len(rows[0])
    for end in (vertices[:width], vertices[-width:]):
        bmesh.ops.triangle_fill(bm, edges=[bm.edges.get((v, end[i-1]))
                                          for i, v in enumerate(end)],
                               use_beauty=True)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(ob.data)
    bm.free()
    return ob


def recalculate_normals(ob):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(ob.data)
    bm.free()


MOUSE_WHEEL_Y = -.099


def mouse_shape(t):
    fullness = sin(t)**.76
    return (.139*fullness*(1-.055*cos(t)), -.163*cos(t),
            .127*fullness*(1-.095*cos(t)))


def mouse_top(rise, angle):
    return .024 + rise*max(0, cos(angle))**.88


def mouse_seam(angle):
    # Sweep the seam toward the nose at the flanks.
    return 1.48 - .31*sin(angle)**2


def mouse_button(root, name, side, cream):
    start = .157

    def patch_point(u, v):
        # The inner angle follows the wheel opening, while the rear
        # boundary depends on angle. Solve the two together.
        t = start + (mouse_seam(0)-start)*v
        for _ in range(5):
            width, y, _ = mouse_shape(t)
            wheel_dist = abs((y-MOUSE_WHEEL_Y)/.041)
            wheel_cut = max(0, 1-wheel_dist**2)**.68
            inner = asin(min(.65, (.0018+.0205*wheel_cut)/width))
            angle = inner+(1.225-inner)*u
            t = start+(mouse_seam(angle)-.030-start)*v
        width, y, rise = mouse_shape(t)
        return side*width*sin(angle), y, mouse_top(rise, angle)

    us = (0, .028, .15, .29, .43, .57, .71, .85, .972, 1)
    vs = (0, .016, .055, .11, .17, .23, .29, .35, .41, .47, .53,
          .59, .65, .71, .77, .83, .89, .94, .982, 1)
    width, length = len(us), len(vs)
    stride = width*length
    points = [patch_point(u, v) for v in vs for u in us]
    vertices = [(x,y,z-(.0012 if v in (0,1) or u in (0,1) else 0))
                for (x,y,z), (u,v) in zip(points, ((u,v) for v in vs for u in us))]
    vertices.extend((x,y,z-.008) for x,y,z in points)
    faces = []
    for row in range(length-1):
        for col in range(width-1):
            i = row*width+col
            face = (i, i+1, i+width+1, i+width)
            faces.extend((face, tuple(stride+j for j in reversed(face))))
    perimeter = (*range(width-1), *range(width-1,stride-1,width),
                 *range(stride-1,stride-width,-1), *range(stride-width,0,-width))
    for i,j in zip(perimeter, (*perimeter[1:], perimeter[0])):
        faces.append((j,i,i+stride,j+stride))
    button = mesh(name, vertices, faces, cream, root)
    recalculate_normals(button)
    return button


def mouse_crack_profile():
    crack_angles = (-pi/2, -1.13, -.85, -.56, -.28, 0,
                    .28, .56, .85, 1.13, pi/2)
    crack_depths = (2.27, 2.02, 2.34, 2.10, 2.38, 2.12,
                    2.38, 2.10, 2.34, 2.02, 2.27)
    angles = []
    for i, (start, end) in enumerate(zip(crack_angles, crack_angles[1:])):
        steps = 2 if i in (0, len(crack_angles)-2) else 3
        angles.extend(start+(end-start)*j/steps for j in range(steps))
    angles.append(pi/2)
    return tuple(zip(angles, np.interp(angles, crack_angles, crack_depths)))


def mouse_sole(row):
    flanks = ((1.003,.018), (.990,.010), (.954,.004), (.902,.001), (.853,0))
    right, left = row[-1], row[0]
    row.extend((right[0]*scale, right[1]*min(1, scale), z) for scale, z in flanks)
    row.extend((left[0]*scale, left[1]*min(1, scale), z) for scale, z in reversed(flanks))
    return row


def mouse_shell(root, butter, crack_profile):
    # Match the dome at the cut and leave a fine seam. The second ring
    # rounds the lip before the cap follows the heel down to the sole.
    outer_wall = .0029
    rows = []
    for fraction, offset in ((0, 0), (.024, .0018), (.065, outer_wall),
                             (.16, outer_wall), (.30, outer_wall),
                             (.45, outer_wall), (.60, outer_wall),
                             (.74, outer_wall), (.86, outer_wall),
                             (.95, outer_wall), (.998, outer_wall)):
        row = []
        for angle, edge_t in crack_profile:
            t = edge_t+(pi-edge_t)*fraction
            width, y, rise = mouse_shape(t)
            rearward = max(0, -cos(t))**3
            radial_offset = offset*sqrt(1-rearward**2)
            row.append(((width+radial_offset)*sin(angle),
                        y+offset*rearward, mouse_top(rise, angle)+radial_offset*cos(angle)))
        # Translate the entire front cross-section including its underside.
        seam_gap = .0007*(1-fraction)
        rows.append([(x, y+seam_gap, z) for x, y, z in mouse_sole(row)])
    return closed_rings("MouseShell", rows, butter, root)


def build_mouse():
    root = empty("TaenggeuMouseRoot")
    cream = material("Mouse matte silicone", "F7F4EC", .60)
    butter = material("Mouse butter eggshell", "F3D477", .62)
    rubber = material("Mouse oat rubber", "BBAF99", .87)
    yolk = material("Mouse golden yolk", "F6D365", .45)
    dark = material("Mouse recessed wheel well", "4A3E36", .72)

    crack_profile = mouse_crack_profile()
    rows = []
    # Align longitudinal rings with the curved seam. The recessed front is
    # one continuous undertray behind the moving panels and their seams.
    sections = [(t, "nose") for t in (.004, .045, .088, .119, .135)]
    sections += [(i/19, "front") for i in range(20)]
    sections += [(i/18, "rear") for i in range(19)]
    for fraction, section in sections:
        row = []
        for i, (crack_angle, edge_t) in enumerate(crack_profile):
            angle = crack_angle if section == "rear" else -pi/2+i*pi/28
            seam = mouse_seam(angle)
            if section == "nose":
                t = fraction
            elif section == "front":
                t = .155+(seam-.010-.155)*fraction
            else:
                t = seam+(edge_t-seam)*fraction
            width, y, rise = mouse_shape(t)
            x = width*sin(angle)
            z = mouse_top(rise, angle)
            drop = 0
            if section != "rear":
                drop = min(.0215, rise*.85, z-.008)
                drop *= min(1, max(0, (1.43-abs(angle))/.14))
                if section == "nose":
                    drop = min(z-.011, drop+.005*cos(angle)**2)
            wheel_distance = (x/.025)**2+((y-MOUSE_WHEEL_Y)/.039)**2
            pocket = min(1, max(0, (2-wheel_distance)/.9))
            height = z-drop
            row.append((x, y, height-pocket*max(0, height-.067)))
        rows.append(mouse_sole(row))
    dome = closed_rings("MouseDome", rows, cream, root)
    dome.data.materials.append(rubber)
    for poly in dome.data.polygons:
        if all(dome.data.vertices[i].co.z < .0041 for i in poly.vertices):
            poly.material_index = 1
            if all(dome.data.vertices[i].co.z == 0 for i in poly.vertices):
                poly.use_smooth = False
    mouse_button(root, "MouseLeftBtn", 1, cream)
    mouse_button(root, "MouseRightBtn", -1, cream)

    mouse_shell(root, butter, crack_profile)

    well_rows = []
    for scale, height in ((.96,.075), (1,.104), (.93,.1045), (.89,.085)):
        row = []
        for i in range(40):
            a = 2*pi*i/40
            x, y = scale*.022*cos(a), MOUSE_WHEEL_Y+scale*.034*sin(a)
            h = height + max(0, (height-.086)/.019)*(.32*(y-MOUSE_WHEEL_Y))
            row.append((x,y,h))
        well_rows.append(row)
    closed_rings("MouseWheelWell", well_rows, dark, root)
    wheel_rows = []
    for x, radius in ((-.012,.010), (-.0117,.016), (-.0105,.021), (-.008,.025),
                      (-.004,.027), (.004,.027), (.008,.025), (.0105,.021),
                      (.0117,.016), (.012,.010)):
        row = []
        for i in range(48):
            a = 2*pi*i/48
            row.append((x,radius*cos(a),radius*sin(a)))
        wheel_rows.append(row)
    wheel = closed_rings("MouseWheel", wheel_rows, yolk, root)
    wheel.location = (0,MOUSE_WHEEL_Y,.126)
    return root


def generate_mouse(wants_renders):
    root = build_mouse()
    path = MODELS / "parts/taenggeu-mouse.glb"
    export(root, path)
    remove_tree(root)
    root = mount(path)
    bpy.context.view_layer.update()
    parts = {ob.name: ob for ob in root.children}
    assert root.name == "TaenggeuMouseRoot"
    assert set(parts) == {"MouseDome", "MouseShell", "MouseLeftBtn", "MouseRightBtn",
                          "MouseWheel", "MouseWheelWell"}
    verify_floor(parts["MouseDome"])
    shell_floor = min(point.z for point in world_mesh(parts["MouseShell"])[0])
    assert shell_floor == 0, shell_floor
    points = [v for ob in root.children_recursive if ob.type == "MESH"
              for v in world_mesh(ob)[0]]
    bounds = [(min(p[i] for p in points), max(p[i] for p in points)) for i in range(3)]
    bounds = (bounds[0], bounds[2], (-bounds[1][1], -bounds[1][0]))
    print("Mouse world bounds (glTF X, Y, Z):", bounds, flush=True)
    print("Mouse dimensions (glTF X, Y, Z):",
          tuple(hi-lo for lo, hi in bounds), flush=True)
    for limits, target in zip(bounds, ((-.140,.140),(0,.153),(-.166,.163))):
        assert all(abs(a-b) < .004 for a,b in zip(limits,target)), bounds
    assert bounds[1][0] == 0
    assert len(root.children_recursive) == len(parts)
    for ob in parts.values():
        assert ob.type == "MESH"
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=.00000001)
        assert all(edge.is_manifold for edge in bm.edges), ob.name
        assert all(vertex.is_manifold for vertex in bm.verts), ob.name
        bm.free()
    trees = {name: BVHTree.FromPolygons(*world_mesh(parts[name]))
             for name in parts}
    for other in ("MouseDome", "MouseLeftBtn", "MouseRightBtn", "MouseWheel"):
        assert not trees["MouseShell"].overlap(trees[other]), ("MouseShell", other)
    wheel = parts["MouseWheel"]
    # The axisymmetric 48-sided profile repeats every 7.5 degrees.
    for step in range(9):
        wheel.rotation_euler.x = step*pi/192
        bpy.context.view_layer.update()
        spin = BVHTree.FromPolygons(*world_mesh(wheel))
        for other in ("MouseDome", "MouseShell", "MouseWheelWell", "MouseLeftBtn", "MouseRightBtn"):
            assert not spin.overlap(trees[other]), (step, other)
    wheel.rotation_euler.x = 0
    for name in ("MouseLeftBtn", "MouseRightBtn"):
        button = parts[name]
        for step in range(17):
            travel = -.008*step/16
            button.location.z = travel
            bpy.context.view_layer.update()
            click = BVHTree.FromPolygons(*world_mesh(button))
            for other, tree in trees.items():
                if other != name:
                    assert not click.overlap(tree), (name, travel, other)
        button.location.z = 0
    print("VERIFIED mouse closed meshes, floor, scroll and click clearance", flush=True)
    if wants_renders:
        scene, camera, floor = studio()
        camera.data.ortho_scale = .485
        scene.view_settings.view_transform = "Khronos PBR Neutral"
        scene.view_settings.exposure = 0
        for light in (ob for ob in scene.objects if ob.type == "LIGHT"):
            light.location *= .22
            light.data.energy *= .0484
            if light.name in {"Fill softbox", "Rear fill"}:
                light.data.energy *= .6
            light.data.size *= .24
            aim(light, (0,0,.07))
        for suffix, location in (("three-quarter",(4.65,2.6,3.3)),
                                 ("top",(0,0,5))):
            target = Vector((0,-.002,.068))
            camera.location = target + Vector(location)
            aim(camera, target)
            scene.render.filepath = str(RENDERS / f"taenggeu-mouse-{suffix}.png")
            bpy.ops.render.render(write_still=True)
        for ob in list(bpy.context.scene.objects):
            if ob.type in {"LIGHT", "CAMERA"} or ob == floor:
                bpy.data.objects.remove(ob, do_unlink=True)
    remove_tree(root)


def generate_headphones():
    part = empty("MusicHeadphones")
    enclosure = material("Warm cocoa headphone shell", "5A4038", .42)
    cushion = material("Dark headphone cushions", "362B2C", .85)
    accent = material("Custard ear cup inlay", "F1C776", .51)
    points = []
    for step in range(29):
        angle = pi * step / 28
        points.append((.43 * cos(angle), .01, -.38 + .435 * sin(angle)))
    tube("Padded headband", points, [.023] * len(points), 1.65, enclosure, part)
    for sign, side in ((-1, "Right"), (1, "Left")):
        oval(side + " cushion", (sign * .414, .01, -.39),
             (.046, .112, .112), cushion, part)
        oval(side + " shell", (sign * .452, .01, -.39),
             (.045, .104, .105), enclosure, part)
        oval(side + " inlay", (sign * .49, .01, -.39),
             (.011, .065, .065), accent, part)
    export(part, MODELS / "parts/music-headphones.glb")
    remove_tree(part)


def pop_up_parts(pile):
    # Withmuu POP-UP MD 01, 03 and 05. Keep the calibrated ivory body underneath.
    v, u = np.mgrid[0:256, 0:512]
    check = ((u//16)%2 + (v//32)%2)
    colors = np.array([[255,247,230], [251,108,105], [208,17,37]])[check]
    plaid = image("Picnic check", np.dstack((colors/255, np.ones_like(u))))
    cotton = material("Check cotton", "FFFFFF", .93, pile, plaid)
    red = material("Cherry binding", "D52233", .9, pile)
    pink = material("Candy kerchief", "FF9DC7", .93, pile)
    rose = material("Satin ribbon", "E95A96", .8)
    black = material("Penguin fleece", "171721", .94, pile)
    white = material("Snow felt", "FFF8ED", .94, pile)
    coral = material("Vermilion", "FF3620", .82, pile)

    def penguin(root):
        cap(root, black, coral, HEAD, costume=True)
        for side in (-1, 1):
            x, z = side*.129, 1.043
            y = front(x,z)-.048
            oval("Eye patch", (x,y,z-HEAD[2]), (.053,.024,.057), white, root, side*.35, trim=True).rotation_euler.x = -.73
            oval("Embroidery", (x-side*.007,y-.019,z-HEAD[2]), (.033,.014,.039),
                 black, root, side*.35, trim=True).rotation_euler.x = -.73
        for z, width, depth in ((.987,.105,.045), (.954,.086,.027)):
            oval("Plush bill", (0,front(0,z)-.093,z-HEAD[2]), (width,.079,depth),
                 coral, root, trim=True)

    def wrap(root):
        cloth = cap(root, cotton, red, HEAD, costume=True)
        # Use vertical checks around the sides instead of spokes around the face.
        uv = cloth.data.uv_layers["SurfaceUV"]
        for face in cloth.data.polygons:
            points = [cloth.data.vertices[i].co for i in face.vertices]
            angles = [atan2(p.x,-p.y) for p in points]
            split = max(angles)-min(angles) > pi
            for i, p, a in zip(face.loop_indices, points, angles):
                u = a/(2*pi) + int(split and a < 0)
                uv.data[i].uv = (u*.75, p.z*.96)
        for side in (-1, 1):
            loop = oval("Folded bow", (side*.105,-.062,.078), (.121,.06,.062),
                        cotton, root, trim=True)
            loop.rotation_euler.y = -side*.41
        oval("Tie", (0,-.069,.061), (.061,.063,.055), red, root, trim=True)

    return {
        "pingu-hood": penguin,
        "pingu-shell": lambda root: skirt(root, white),
        "gingham-wrap": wrap,
        "gingham-shell": lambda root: skirt(root, cotton),
        "weekend-scarf": lambda root: towel(root, pink, rose, kerchief=True),
        "weekend-glasses": lambda root: winter_glasses(root, weekend=True),
        "weekend-shell": lambda root: skirt(root, material("Strawberry milk", "FFBFD1", .92, pile)),
    }


def verify_pop_up():
    for style, hat in (("pingu","hood"), ("gingham","wrap"), ("weekend","scarf")):
        root = mount(MODELS / "taenggeu-fresh.glb")
        group = next(ob for ob in root.children if ob.name == "BodyGroup")
        slots = {ob.name: ob for ob in group.children}
        shell = slots["Slot_Shell"]
        for ob in list(shell.children):
            remove_tree(ob)
        replacement = mount_part(style+"-shell", shell)
        for ob in list(replacement.children):
            ob.parent = shell
        remove_tree(replacement)
        verify_postures(root)
        head = mount_part(style+"-"+hat, slots["Anchor_HeadTop"])
        verify_fit(head, slots["BodyMesh"], slots["Slot_Face"], shell, .015)
        if style == "weekend":
            eyes = mount_part("weekend-glasses", slots["Anchor_EyeBridge"])
            verify_fit(eyes, slots["BodyMesh"], slots["Slot_Face"], shell, .015)
            for ob in eyes.children:
                tree = BVHTree.FromPolygons(*world_mesh(ob))
                assert not any(tree.overlap(BVHTree.FromPolygons(*world_mesh(h))) for h in head.children)
        remove_tree(root)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    (MODELS / "parts").mkdir(parents=True, exist_ok=True)
    RENDERS.mkdir(parents=True, exist_ok=True)
    if "--headphones-only" in sys.argv:
        generate_headphones()
        return
    starter = ROOT / "skins/presets/official-starter/parts"
    if "--mouse-only" not in sys.argv:
        for filename, attach in pop_up_parts(normal_tile()).items():
            TRIANGLE_LIMITS[filename] = 8000
            part = empty(filename)
            attach(part)
            path = MODELS / "parts" / (filename+".glb")
            export(part, path)
            copyfile(path, starter / filename / "model.glb")
            remove_tree(part)
        if "--pop-up-only" in sys.argv or "--rewards-only" in sys.argv:
            verify_pop_up()
        if "--pop-up-only" in sys.argv:
            return
    if "--character-only" not in sys.argv:
        generate_mouse("--models-only" not in sys.argv)
    if "--mouse-only" in sys.argv:
        return
    if "--rewards-only" not in sys.argv:
        generate_headphones()
    pile = normal_tile()
    mats = {}
    for variant, (fabric, shell, thread) in PALETTE.items():
        color_map = toast_texture() if variant == "baked" else None
        mats[variant] = material(variant+" plush", fabric, .92, pile, color_map=color_map)
        mats[variant+"Shell"] = material(variant+" shell plush", shell, .92, pile)
        mats[variant+"Thread"] = material(variant+" embroidery", thread, .87)
    mats["blush"] = material("Rose cheek blush", "F4889E", .96)
    mats["tongue"] = material("Happy smile tongue", "F6A39E", .90)
    mats["bakedFoot"] = material("Toasted foot plush", "D9A06E", .92, pile)
    mats["cap"] = material("Cream polka-dot plush", "F1CE8C", .93, pile,
                          color_map=hood_texture())
    mats["capTrim"] = material("Buttercream fabric trim", "F4D495", .93, pile)
    mats["glasses"] = (material("Black acetate", "141216", .25),
                       material("Smoked brown lenses", "281C14", .20))
    terry = material("Ivory terrycloth", "F6EAD3", .96, pile)
    roll = material("Rolled terrycloth hem", "F1E4CB", .96, pile)
    for filename, name, attach in (
        ("winter-glasses", "WinterGlasses", winter_glasses),
        ("winter-collar", "WinterCollar", lambda root: collar(root, pile)),
        ("patchwork-egg", "PatchworkEgg", lambda root: patchwork_egg(root, pile)),
        ("yellow-jagged-shell", "YellowJaggedShellPart",
         lambda root: skirt(root, mats["freshShell"])),
        ("polka-dot-cap", "PolkaDotCapPart",
         lambda root: cap(root, mats["cap"], mats["capTrim"], HEAD)),
        ("round-sunglasses", "RoundSunglassesPart",
         lambda root: glasses(root, mats["glasses"], BRIDGE)),
        ("sauna-yangmeori", "SaunaYangmeoriPart",
         lambda root: towel(root, terry, roll)),
    ):
        if "--rewards-only" in sys.argv and filename not in ("winter-collar", "winter-glasses", "patchwork-egg"):
            continue
        part = empty(name)
        path = MODELS / "parts" / (filename+".glb")
        attach(part)
        export(part, path)
        copyfile(path, starter / filename / "model.glb")
        remove_tree(part)
    if "--rewards-only" in sys.argv:
        return
    wants_renders = "--models-only" not in sys.argv
    if wants_renders:
        scene, camera, floor = studio()
    with TemporaryDirectory(prefix="taenggeu-front-matte-") as temp_dir:
        matte_dir = Path(temp_dir)
        for variant, filename, views in (
            ("fresh", "taenggeu-fresh", (("front",0,0), ("three-quarter",38,.54),
                                       ("side",90,.23), ("back",180,.23))),
            ("baked", "taenggeu-baked-egg", (("front",0,0), ("three-quarter",38,.54))),
            ("baked-naked", "taenggeu-baked-naked", (("front",0,0),)),
        ):
            root = character(variant, mats)
            export(root, MODELS / (filename+".glb"))
            remove_tree(root)
            root = mount(MODELS / (filename+".glb"))
            verify_postures(root)
            if wants_renders:
                render_expression(root)
                for label, angle, rise in views:
                    render(scene, camera, filename+"-"+label, angle, rise)
                if variant in ("fresh", "baked-naked"):
                    render_expression(root, "Happy", blush=True)
                    render(scene, camera, filename+"-happy", 0,.10)
                    render_expression(root, "Closed")
                    render(scene, camera, filename+"-closed", 0,.10)
                    if variant == "fresh":
                        for expression in EXPRESSIONS[3:]:
                            render_expression(root, expression, blush=expression in ("Shy", "Focused", "Gulp"))
                            render(scene, camera, filename+"-"+expression.lower(), 0,.10)
                    render_expression(root)
                floor.hide_render = scene.render.film_transparent = True
                scene.cycles.samples = 8
                render(scene, camera, filename, 0, 0, directory=matte_dir)
                floor.hide_render = scene.render.film_transparent = False
                scene.cycles.samples = 24
                render_posture(root, sitting=True)
                render(scene, camera, filename+"-sitting-three-quarter", 38, .54, target=(0,0,.515))
                if variant == "fresh":
                    render(scene, camera, filename+"-sitting-side", 90, .23, target=(0,0,.515))
            remove_tree(root)
        if wants_renders:
            subprocess.run(["python3", str(Path(__file__).with_name("calibrate_reference.py")),
                            str(matte_dir)], check=True)
        verify_pop_up()
        baked = mount(MODELS / "taenggeu-baked-egg.glb")
        group = next(ob for ob in baked.children if ob.name == "BodyGroup")
        slots = {ob.name: ob for ob in group.children}
        skin, face_slot, shell_slot = (slots[name] for name in ("BodyMesh", "Slot_Face", "Slot_Shell"))
        head = slots["Anchor_HeadTop"]
        verify_fit(head, skin, face_slot, shell_slot, .014)
        verify_fit(slots["Anchor_EyeBridge"], skin, face_slot, shell_slot, .004,
                   bonnet=next(ob for ob in head.children if ob.name.startswith("PolkaDotBonnet")))
        remove_tree(baked)
        for variant in ("fresh", "baked-naked"):
            base = "taenggeu-"+variant
            root = mount(MODELS / (base+".glb"))
            render_expression(root)
            render_posture(root)
            group = next(ob for ob in root.children if ob.name == "BodyGroup")
            slots = {ob.name: ob for ob in group.children}
            head, eyes = slots["Anchor_HeadTop"], slots["Anchor_EyeBridge"]
            spectacles = mount_part("winter-glasses", eyes)
            verify_fit(spectacles, slots["BodyMesh"], slots["Slot_Face"], slots["Slot_Shell"], .012)
            remove_tree(spectacles)
            hat = mount_part("sauna-yangmeori", head)
            verify_fit(hat, slots["BodyMesh"], slots["Slot_Face"], slots["Slot_Shell"], .003)
            if wants_renders:
                for label, angle, rise in (("front",0,0), ("three-quarter",38,.54)):
                    render(scene, camera, base+"-sauna-yangmeori"+"-"+label,
                       angle, rise)
            remove_tree(hat)
            if variant != "baked-naked":
                shell = slots["Slot_Shell"]
                for ob in list(shell.children):
                    remove_tree(ob)
                mount_part("yellow-jagged-shell", shell)
                glasses_part = mount_part("round-sunglasses", eyes)
                verify_fit(glasses_part, slots["BodyMesh"], slots["Slot_Face"], shell, .004)
                if wants_renders:
                    render(scene, camera, base+"-round-sunglasses"+"-three-quarter", 38,.54)
                remove_tree(glasses_part)
                bonnet = mount_part("polka-dot-cap", head)
                verify_fit(bonnet, slots["BodyMesh"], slots["Slot_Face"], shell, .014)
                if wants_renders:
                    render(scene, camera, base+"-polka-dot-cap"+"-three-quarter", 38,.54)
            remove_tree(root)


if __name__ == "__main__":
    main()
