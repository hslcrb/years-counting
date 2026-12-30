"""blender -b -t 2 -P scripts/fireworks.py -- /tmp/2027-fireworks.blend

Draw four independently editable firework shells and bake their 3D control
points into the small vertex stream used by the browser.
"""
from pathlib import Path
from math import cos, sin, pi, sqrt
from random import Random
from struct import pack
import sys

import bpy
from mathutils import Vector

root = Path(__file__).resolve().parents[1]
output = Path(sys.argv[sys.argv.index('--') + 1]) if '--' in sys.argv else root.parent / '2027-fireworks.blend'
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.world = bpy.data.worlds.new('Midnight')
scene.world.color = (.0008, .0017, .005)
scene.render.engine = 'CYCLES'
scene.cycles.samples = 4
scene.cycles.use_denoising = False
scene.render.resolution_x, scene.render.resolution_y = 1500, 900
scene.render.resolution_percentage = 100
scene.render.fps = 30
scene.frame_end = 180
bpy.ops.object.camera_add(location=(0, 0, 8))
cam = scene.camera = bpy.context.object
cam.data.type = 'ORTHO'
cam.data.ortho_scale = 7.2
cam.name = 'The lake at midnight'
rng = Random(20270101)
N, count = 208, 4


def light(name, rgb, power):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*rgb, 1)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    lamp = tree.nodes.new('ShaderNodeEmission')
    lamp.inputs[0].default_value = (*rgb, 1)
    lamp.inputs[1].default_value = power
    out = tree.nodes.new('ShaderNodeOutputMaterial')
    tree.links.new(lamp.outputs[0], out.inputs[0])
    return mat


colors = [light('Cobalt', (.043, .18, 1.), 1.4),
          light('Periwinkle', (.12, .34, 1.), 1.9),
          light('Ice', (.27, .48, 1.), 2.6),
          light('Magnesium', (.71, .84, 1.), 16)]


def make_shell(name, position, radius, form):
    shape = bpy.data.curves.new(name, type='CURVE')
    shape.dimensions = '3D'
    shape.resolution_u = 16
    shape.bevel_depth = .0014
    shape.bevel_resolution = 1
    for mat in colors:
        shape.materials.append(mat)
    obj = bpy.data.objects.new(name, shape)
    scene.collection.objects.link(obj)
    obj.location = position
    obj.scale = (radius,) * 3
    for i in range(N):
        # A spinning peony, a broad falling willow, a silver palm and a dense dahlia.
        theta = i * pi * (3 - sqrt(5)) + rng.uniform(-.15, .15)
        if form == 2:
            theta = (i % 18) * pi / 9 + rng.uniform(-.075, .075)
        z = rng.uniform(-.86, .86)
        length = rng.uniform(.77, 1.08) * (.60 if i % 5 == 0 else 1.)
        plane = length * sqrt(1 - z ** 2)
        v = Vector((cos(theta) * plane, sin(theta) * plane, z * length))
        wind = rng.uniform(.025, .085) * (-1 if form == 0 else 1)
        curl = Vector((-sin(theta), cos(theta), 0)) * rng.uniform(-.03, .03)
        drop = rng.uniform(.14, .30) * [1., 1.38, .76, .56][form]
        spline = shape.splines.new('BEZIER')
        spline.bezier_points.add(1)
        a, b = spline.bezier_points
        for p in (a, b):
            p.handle_left_type = p.handle_right_type = 'FREE'
        a.co = (0, 0, 0)
        a.handle_right = v * .52
        b.co = v + Vector((wind, -drop, 0))
        b.handle_left = v * .9 + Vector((wind*.26, -.1*drop, 0.)) + curl
        a.radius = rng.uniform(.06, .28)
        b.radius = rng.uniform(.4, 1.7)
        spline.material_index = rng.choices([0, 1, 2], [55, 26, 19])[0]
    # A single curve per shell. Blender preview grows the path toward its tip.
    for frame, factor in [(1, .01), (14, .5), (39, .82), (86, 1.)]:
        shape.bevel_factor_end = factor
        shape.keyframe_insert('bevel_factor_end', frame=frame)
    for frame, factor in [(1, 0.), (42, .03), (122, 1.)]:
        shape.bevel_factor_start = factor
        shape.keyframe_insert('bevel_factor_start', frame=frame)
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=.016*radius, location=position)
    flash = bpy.context.object
    flash.name = name + ' · ignition'
    flash.data.materials.append(colors[-1])
    for frame, size in [(1, 2.), (26, 1.), (65, .58), (95, 0.)]:
        flash.scale = (size,) * 3
        flash.keyframe_insert('scale', frame=frame)
    return shape


shells = [
    make_shell('01 · Peony', (-2.5, .48, 0.), 1.2, 0),
    make_shell('02 · Willow', (1.96, .78, -.2), 1.06, 1),
    make_shell('03 · Palm', (2.92, -.05, .12), .64, 2),
    make_shell('04 · Dahlia', (-1.35, 1.06, -.21), .48, 3),
]
# Bloom for Blender's render. Browser bloom is folded into each ribbon.
scene.use_nodes = True
tree = scene.node_tree
tree.nodes.clear()
view = tree.nodes.new('CompositorNodeRLayers')
glare = tree.nodes.new('CompositorNodeGlare')
glare.glare_type = 'FOG_GLOW'
glare.threshold = .55
glare.size = 7
out = tree.nodes.new('CompositorNodeComposite')
tree.links.new(view.outputs['Image'], glare.inputs[0])
tree.links.new(glare.outputs[0], out.inputs[0])
scene.frame_set(45)
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(output), compress=True)
# One instance per spline. Each row is a pair of handles, tip, start, width and tint.
stream = bytearray()
for shell in shells:
    for spline in shell.splines:
        a, b = spline.bezier_points
        point = (*a.handle_right, *b.handle_left, *b.co)
        stream += pack('<9b3B', *(round(x * 88) for x in point),
                       round(a.radius * 800), round(b.radius * 145), spline.material_index)
dest = root / 'public/sky/filaments.bin'
dest.parent.mkdir(exist_ok=True, parents=True)
dest.write_bytes(stream)
print('Exported', len(stream), 'bytes from', N * count, 'Bezier splines')
