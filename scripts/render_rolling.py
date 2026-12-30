"""Render an unprinted, curled cotton sheet. Run from the repository root.
blender -b -t 3 --python scripts/render_rolling.py -- /workspace/2027-rolling.blend
"""
import bpy
from math import cos, exp, pi, sin
from pathlib import Path
from mathutils import Vector
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
bpy.context.preferences.filepaths.save_version = 0
scene.render.engine = 'CYCLES'
scene.cycles.samples = 24
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 2
scene.render.resolution_x, scene.render.resolution_y = 1536, 1024
scene.render.resolution_percentage = 100
scene.render.film_transparent = True
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.color_mode = 'RGBA'
scene.render.image_settings.quality = 76
scene.view_settings.view_transform = 'Standard'
scene.view_settings.exposure = -1.68
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (0.25, 0.25, 0.25)
scene.render.filepath = str(Path('public/rolling/sheet.webp').resolve())

# A single continuous 12 x 8 sheet. Lift three corners and turn up the lower right.
verts, faces = [], []
nx, ny = 240, 160
for j in range(ny + 1):
    for i in range(nx + 1):
        x, y = 12*i/nx-6, 8*j/ny-4
        folded = max(0, x-y-8.26)
        angle = 1.71*folded
        shift = .5*(folded - sin(angle)/1.71)
        z = .414*(1-cos(angle)) + .23*exp(-.76*((x+6)**2+(y-4)**2))
        z += .082*exp(-1.8*(x-6)**2) + .115*exp(-1.1*(y+4)**2)*cos(x*.85)
        z += .048*sin(x*1.36+y*.65)+.035*sin(y*2.3+x*.94)+.012*cos(x*3.1-y*3.9)
        z += .009*cos(x*5+y*1.2)+.003*sin(25*y+2*x)
        verts.append((x-shift+.01*sin(3*y), y+shift+.014*sin(5*x), z))
        if i*j:
            n = len(verts)-1
            faces.append((n-nx-2, n-nx-1, n, n-1))
mesh = bpy.data.meshes.new('Deckled edge 240 × 160')
mesh.from_pydata(verts, [], faces)
mesh.update()
paper = bpy.data.objects.new('2027 • Cotton stock', mesh)
scene.collection.objects.link(paper)
for face in mesh.polygons:
    face.use_smooth = True
paper.modifiers.new(name='180 gsm', type='SOLIDIFY').thickness = .014
mat = bpy.data.materials.new('Warm rag paper')
paper.data.materials.append(mat)
mat.use_nodes = True
nodes, link = mat.node_tree.nodes, mat.node_tree.links.new
surface = nodes.get('Principled BSDF')
surface.inputs['Roughness'].default_value = .86
uv = nodes.new('ShaderNodeTexCoord')
uv.location = (-1050, 50)
def texture(frequency, pos):
    tex = nodes.new('ShaderNodeTexNoise')
    tex.location = (-760, pos)
    tex.inputs['Scale'].default_value = frequency
    tex.inputs['Detail'].default_value = 2.5
    link(uv.outputs['Object'], tex.inputs['Vector'])
    return tex
pulp = texture(11, 210)
dye = nodes.new('ShaderNodeValToRGB')
dye.location = (-465, 240)
dye.color_ramp.elements[0].color = (.74, .676, .507, 1)
dye.color_ramp.elements[1].color = (1, .974, .896, 1)
link(pulp.outputs['Fac'], dye.inputs['Fac'])
link(dye.outputs['Color'], surface.inputs['Base Color'])
fibre = texture(86, -170)
grain = nodes.new('ShaderNodeBump')
grain.location = (-440, -150)
grain.inputs['Strength'].default_value = .25
grain.inputs['Distance'].default_value = .0045
link(fibre.outputs['Fac'], grain.inputs['Height'])
link(grain.outputs['Normal'], surface.inputs['Normal'])

def softbox(name, loc, size, energy):
    light = bpy.data.lights.new(name, 'AREA')
    light.shape = 'DISK'
    light.size, light.energy = size, energy
    obj = bpy.data.objects.new(name, light)
    scene.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = (-Vector(loc)).to_track_quat('-Z','Y').to_euler()
softbox('Window', (-5.5, 2.6, 10), 8, 3550)
softbox('Fill', (6, -3, 10), 7, 2150)
cam = bpy.data.cameras.new('Stationery')
cam.type, cam.ortho_scale = 'ORTHO', 12.12
scene.camera = bpy.data.objects.new('Stationery', cam)
scene.collection.objects.link(scene.camera)
scene.camera.location = (0, 0, 13)
dest = sys.argv[sys.argv.index('--')+1] if '--' in sys.argv else '2027-rolling.blend'
bpy.ops.wm.save_as_mainfile(filepath=str(Path(dest).resolve()), compress=True)
bpy.ops.render.render(write_still=True)
