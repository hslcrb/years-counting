// Three.js owns the stage camera, object transforms and instanced geometry.
// Use a single specialised WebGL2 program in place of a general scene renderer.
import { OrthographicCamera, Matrix4, InstancedBufferGeometry, Float32BufferAttribute,
  InstancedInterleavedBuffer, InterleavedBufferAttribute } from 'three'
import { shellLayout, pixelScale, readSplines, stride, rays } from './sky-shapes.js'

const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 vertex;
layout(location=1) in vec3 handleA;
layout(location=2) in vec3 handleB;
layout(location=3) in vec3 tip;
layout(location=4) in vec3 material;
uniform vec4 stage; // age, radius, strength, running seconds
uniform mat4 transform;
uniform mat4 camera;
out vec2 uv;
out vec3 colour;
out float seed;
flat out int kind;
vec3 curve(float t) {
  float u = 1. - t;
  return (3.*t*u*(u*handleA + t*handleB) + t*t*t*tip)/88.;
}
void main() {
  float age = stage.x;
  float radius = stage.y;
  float power = stage.z;
  kind = int(vertex.z);
  uv = vertex.xy;
  seed = material.x / 255.;
  float weight = material.y / 255.;
  vec3 tint = mix(vec3(.13,.35,1.), vec3(.48,.72,1.), material.z*.5);
  float burn = 1. - smoothstep(.56 + seed*.21, 1.01, age);
  // Instance zero carries the ignition halo. Other instances are depth-sorted
  // by additive blending, so we need no depth buffer and no per-frame sorting.
  if (gl_InstanceID == 0) {
    if (kind == 0) { gl_Position = vec4(2.,2.,2.,1.); return; }
    kind = 2;
    float fade = (1. - smoothstep(.56, .99, age)) * (.9 + 1.7*exp(-17.*age));
    colour = power * fade * vec3(.245,.48,1.);
    gl_Position = camera * vec4(transform[3].xy + uv * max(26., radius * .47), 0., 1.);
    return;
  }
  // Quick expansion, then drag. The authoring curves already include gravity.
  float local = max(0., age - .025*seed);
  float end = 1. - exp(-local * (3.7 + weight*1.3));
  float start = end * (seed*seed*.54 + smoothstep(.47,1.,age)*.46);
  float t = kind == 0 ? mix(start, end, vertex.x) : end;
  vec3 p = curve(t);
  vec3 world = (transform * vec4(p,1.)).xyz;
  // Additional free fall after the initial bloom.
  world.y -= .22 * radius * local*local*local;
  float strength = (.12 + .82*weight*weight) * power * burn * smoothstep(0., .105, age);
  strength *= clamp(.75 + p.z*.5, .35, 1.2);
  if (kind == 0) {
    vec2 tangent = (transform * vec4(curve(t+.012) - p, 0.)).xy;
    vec2 normal = vec2(-tangent.y, tangent.x) / max(length(tangent), .001);
    world.xy += normal * vertex.y * (1.05 + weight*.76);
    colour = mix(tint,vec3(.67,.84,1.),pow(max(0., vertex.x), 4.)) * strength;
  } else {
    float flicker = .52 + .48*sin(stage.w*(7.+seed*14.) + 53.*seed);
    float bright = pow(flicker, 2.) + .25;
    world.xy += vertex.xy * (2.4 + 5.*weight*bright);
    colour = mix(tint, vec3(.71,.91,1.), .48) * strength * (.45 + bright*1.1);
  }
  gl_Position = camera * vec4(world, 1.);
}`

const fragment = `#version 300 es
precision highp float;
in vec2 uv;
in vec3 colour;
in float seed;
flat in int kind;
uniform vec4 stage;
out vec4 light;
void main() {
  vec3 rgb;
  if (kind == 0) {
    // Analytic hairline core and a wider, low-power scattering halo.
    float d = abs(uv.y);
    float filament = exp(-d*d*17.) + .106*(1.-d);
    float trail = smoothstep(.0,.32,uv.x) * (1.-smoothstep(.83,1.,uv.x));
    float dust = sin((uv.x*24.+seed*127.)*6.283);
    float spark = smoothstep(.93,1.,dust) * (.5+.5*sin(stage.w*9.+seed*250.+uv.x*40.));
    rgb = colour * filament * (trail*.83 + spark*1.6);
  } else {
    float d = length(uv);
    float spike = exp(-min(abs(uv.x),abs(uv.y))*72.)*max(0.,1.-d);
    if (kind == 1) {
      rgb = colour * (1.9*exp(-d*d*83.) + .25*exp(-d*3.8) + .32*spike);
    } else {
      rgb = colour * (4.*exp(-d*d*930.) + 1.1*exp(-d*10.) + .37*exp(-d*3.9) + .21*spike);
    }
  }
  light = vec4(rgb, max(rgb.r,max(rgb.g,rgb.b)));
}`

function shader(gl, type, source) {
  const result = gl.createShader(type)
  gl.shaderSource(result, source)
  gl.compileShader(result)
  return result
}

// Extrude one tapered strip and a billboard per ray. The same index and
// vertex buffers are shared by the four groups throughout their lifetime.
function ribbon(segments) {
  const positions = [], indices = []
  for (let i=0; i<=segments; ++i) {
    const t = i/segments, k = i*2
    positions.push(t,-1,0, t,1,0)
    if (i) indices.push(k-2,k-1,k, k,k-1,k+1)
  }
  const k = positions.length/3
  positions.push(-1,-1,1, -1,1,1, 1,-1,1, 1,1,1)
  indices.push(k,k+1,k+2, k+2,k+1,k+3)
  const geo = new InstancedBufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geo.setIndex(indices)
  return geo
}

function upload(gl, paths, geo) {
  function buffer(target, array) {
    const handle = gl.createBuffer()
    gl.bindBuffer(target, handle)
    gl.bufferData(target, array, gl.STATIC_DRAW)
    return handle
  }
  const indices = buffer(gl.ELEMENT_ARRAY_BUFFER, geo.index.array)
  const vertices = buffer(gl.ARRAY_BUFFER, geo.attributes.position.array)
  const instances = new InstancedInterleavedBuffer(new Uint8Array(paths[0].buffer), stride)
  const splines = buffer(gl.ARRAY_BUFFER, instances.array)
  return paths.map(path => {
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices)
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, splines)
    for (let i=0; i<4; i++) {
      const field = new InterleavedBufferAttribute(instances, 3, i*3)
      gl.enableVertexAttribArray(i+1)
      gl.vertexAttribPointer(i+1, field.itemSize, i === 3 ? gl.UNSIGNED_BYTE : gl.BYTE,
        false, field.data.stride, path.byteOffset + field.offset)
      gl.vertexAttribDivisor(i+1, 1)
    }
    return vao
  })
}

export async function skyRenderer(gl, low) {
  const response = await fetch('/sky/filaments.bin', { credentials:'omit', mode:'same-origin', redirect:'error' })
  if (!response.ok) throw Error('Missing firework geometry')
  const paths = readSplines(await response.arrayBuffer())
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const part = shader(gl, type, source)
    gl.attachShader(program, part)
    gl.deleteShader(part)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  const stage = gl.getUniformLocation(program, 'stage')
  const model = gl.getUniformLocation(program, 'transform')
  const view = gl.getUniformLocation(program, 'camera')
  const camera = new OrthographicCamera(0,1,1,0,-4096,4096)
  const geo = ribbon(low ? 8 : 12)
  const meshes = upload(gl, paths, geo)
  const matrix = new Matrix4(), other = new Matrix4()
  const storage = new Float32Array(16)
  const offsets = [.35,.55,.22,.48], periods = [5.5,5.2,4.6,4.25]
  let groups, height
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE)
  return {
    resize(w,h) {
      const scale = pixelScale(w,h,devicePixelRatio,low)
      gl.canvas.width = Math.max(1,Math.round(w*scale))
      gl.canvas.height = Math.max(1,Math.round(h*scale))
      gl.viewport(0,0,gl.canvas.width,gl.canvas.height)
      height = h
      camera.right = w || 1
      camera.top = h || 1
      camera.updateProjectionMatrix()
      gl.uniformMatrix4fv(view, false, camera.projectionMatrix.toArray(storage))
      groups = shellLayout(w,h)
    },
    render(seconds) {
      gl.clear(gl.COLOR_BUFFER_BIT)
      for (let i=0; i<groups.length; ++i) {
        const [x,y,r,intensity] = groups[i]
        const cycle = seconds/periods[i] + offsets[i]
        const age = cycle%1
        const angle = Math.floor(cycle) * 2.4 + i*.2
        // Yaw a new shell before ignition. Rotation about the vertical
        // axis changes depth while preserving the downward pull.
        matrix.makeRotationY(angle + .08*age)
        matrix.multiply(other.makeScale(r,r,r))
        matrix.setPosition(x + Math.sin(angle)*r*.075, height-y + Math.sin(angle*2)*r*.09,0)
        gl.uniformMatrix4fv(model, false, matrix.toArray(storage))
        gl.uniform4f(stage, age, r, intensity, seconds)
        gl.bindVertexArray(meshes[i])
        gl.drawElementsInstanced(gl.TRIANGLES, geo.index.count, gl.UNSIGNED_SHORT, 0, low ? 142 : rays)
      }
    }
  }
}
