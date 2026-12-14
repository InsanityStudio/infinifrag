// 1:1 WebGL2 port of engine.pyc OpenGL 1.1 rendering
import { IFCamera, IFWorldData } from '../shared/datatypes.ts';
import {
  getProjectileColorFromDesc,
  getProjectileRadiusFromDesc,
  getProjectileShapeFromDesc,
  myord,
} from '../shared/projCalc.ts';
import {
  FLAG_RED,
  SHAPE_DIAMOND,
  SHAPE_STAR,
  SPRITE_COLORS,
} from '../shared/protocol.ts';

const VS_SRC = `#version 300 es
precision mediump float;
in vec3 aPos;
in vec4 aColor;
uniform mat4 uMVP;
out vec4 vColor;
out vec3 vWorldPos;
void main() {
  gl_Position = uMVP * vec4(aPos, 1.0);
  vColor = aColor;
  vWorldPos = aPos;
}
`;

const FS_SRC = `#version 300 es
precision mediump float;
in vec4 vColor;
in vec3 vWorldPos;
uniform vec3 uCamPos;
uniform float uGridFade;
out vec4 outColor;
void main() {
  float dist = length(vWorldPos - uCamPos);
  float fog = smoothstep(25.0, 85.0, dist);
  float alpha = vColor.a;
  if (uGridFade > 0.5) {
    alpha *= (1.0 - smoothstep(12.0, 50.0, dist));
  }
  outColor = vec4(vColor.rgb * (1.0 - fog), alpha);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(s) || 'Shader compile error');
  }
  return s;
}

function mat4Multiply(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function mat4Perspective(fovDeg: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1.0 / Math.tan((fovDeg * Math.PI) / 360);
  const nf = 1 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1;
  m[14] = 2 * far * near * nf;
  return m;
}

function mat4RotateX(deg: number): Float32Array {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const m = new Float32Array(16);
  m[0] = 1;
  m[5] = c;
  m[6] = s;
  m[9] = -s;
  m[10] = c;
  m[15] = 1;
  return m;
}

function mat4RotateY(deg: number): Float32Array {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const m = new Float32Array(16);
  m[0] = c;
  m[2] = -s;
  m[5] = 1;
  m[8] = s;
  m[10] = c;
  m[15] = 1;
  return m;
}

function mat4Translate(x: number, y: number, z: number): Float32Array {
  const m = new Float32Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[12] = x;
  m[13] = y;
  m[14] = z;
  m[15] = 1;
  return m;
}

class DynamicBatch {
  data: Float32Array;
  count = 0;

  constructor(initialVerts = 16384) {
    this.data = new Float32Array(initialVerts * 7);
  }

  reset(): void {
    this.count = 0;
  }

  private ensure(extraVerts: number): void {
    const needed = (this.count + extraVerts) * 7;
    if (needed <= this.data.length) return;
    const next = new Float32Array(Math.max(needed * 2, this.data.length * 2));
    next.set(this.data.subarray(0, this.count * 7));
    this.data = next;
  }

  vertex(x: number, y: number, z: number, r: number, g: number, b: number, a = 1): void {
    this.ensure(1);
    const o = this.count * 7;
    this.data[o] = x;
    this.data[o + 1] = y;
    this.data[o + 2] = z;
    this.data[o + 3] = r;
    this.data[o + 4] = g;
    this.data[o + 5] = b;
    this.data[o + 6] = a;
    this.count++;
  }

  tri(
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    x3: number, y3: number, z3: number,
    r: number, g: number, b: number, a = 1
  ): void {
    this.ensure(3);
    this.vertex(x1, y1, z1, r, g, b, a);
    this.vertex(x2, y2, z2, r, g, b, a);
    this.vertex(x3, y3, z3, r, g, b, a);
  }

  quad(
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    x3: number, y3: number, z3: number,
    x4: number, y4: number, z4: number,
    r: number, g: number, b: number, a = 1
  ): void {
    this.ensure(6);
    this.vertex(x1, y1, z1, r, g, b, a);
    this.vertex(x2, y2, z2, r, g, b, a);
    this.vertex(x3, y3, z3, r, g, b, a);
    this.vertex(x1, y1, z1, r, g, b, a);
    this.vertex(x3, y3, z3, r, g, b, a);
    this.vertex(x4, y4, z4, r, g, b, a);
  }

  line(
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    r: number, g: number, b: number, a = 1
  ): void {
    this.ensure(2);
    this.vertex(x1, y1, z1, r, g, b, a);
    this.vertex(x2, y2, z2, r, g, b, a);
  }
}

export class IFRenderer {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private uMVP: WebGLUniformLocation;
  private uCamPos: WebGLUniformLocation;
  private uGridFade: WebGLUniformLocation;
  private vao: WebGLVertexArrayObject;
  private vbo: WebGLBuffer;

  private tris = new DynamicBatch(65536);
  private addTris = new DynamicBatch(1024); // additive-blended CTF flag columns
  private lines = new DynamicBatch(32768);
  private gridLines = new DynamicBatch(1024);
  private mvp: Float32Array = new Float32Array(16);

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
    if (!gl) throw new Error('WebGL2 is not supported in this browser');
    this.gl = gl;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VS_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FS_SRC);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'Program link error');
    }
    this.program = prog;
    this.uMVP = gl.getUniformLocation(prog, 'uMVP')!;
    this.uCamPos = gl.getUniformLocation(prog, 'uCamPos')!;
    this.uGridFade = gl.getUniformLocation(prog, 'uGridFade')!;

    this.vao = gl.createVertexArray()!;
    this.vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);

    const aPos = gl.getAttribLocation(prog, 'aPos');
    const aColor = gl.getAttribLocation(prog, 'aColor');
    const stride = 7 * 4;
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(aColor);
    gl.vertexAttribPointer(aColor, 4, gl.FLOAT, false, stride, 3 * 4);
    gl.bindVertexArray(null);

    // Exact engine.pyc __init__ GL state:
    gl.clearColor(0.0, 0.0, 0.0, 1.0);
    gl.clearDepth(1.0);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, w, h);
  }

  render(worldData: IFWorldData, camera: IFCamera): void {
    const gl = this.gl;
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // Increased far clip plane from original 50.0 to 250.0 so the entire 60x60 map renders without clipping
    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const proj = mat4Perspective(45, aspect, 0.1, 250.0);
    // Exact engine.pyc draw():
    // glRotatef(-phi, 1, 0, 0); glRotatef(-theta, 0, 1, 0); glTranslatef(-x, -z, -y);
    const rx = mat4RotateX(-camera.phi);
    const ry = mat4RotateY(-camera.theta);
    const tr = mat4Translate(-camera.x, -camera.z, -camera.y);
    const view = mat4Multiply(rx, mat4Multiply(ry, tr));
    this.mvp = mat4Multiply(proj, view);

    this.tris.reset();
    this.addTris.reset();
    this.lines.reset();
    this.gridLines.reset();

    // 1. Map cubes (exact engine.pyc order: cubes, then ground, then players, then projectiles, then flags)
    for (const block of worldData.map.data.values()) {
      this.drawCube(block.x, block.z, block.y, block.desc);
    }

    // 2. Ground plane, valid tiles, and grid lines
    this.drawGround(worldData);

    // 3. Other players (8x8 billboards)
    for (const [pid, player] of worldData.players.entries()) {
      if (pid === worldData.id) continue;
      this.drawPlayer(
        player.x,
        player.z - camera.HEIGHT,
        player.y,
        player.desc,
        player.flag,
        camera.theta
      );
    }

    // 4. Projectiles (exact wireframe diamond / star from engine.pyc)
    for (const p of worldData.projectiles) {
      this.drawProjectile(p.x, p.z, p.y, p.desc);
    }

    // 5. CTF Flag columns (additive-blended 1x3x1 boxes)
    if (worldData.playingCTF) {
      this.drawFlagThing(worldData.flagLocations[0][0], 0, worldData.flagLocations[0][1], FLAG_RED);
      this.drawFlagThing(worldData.flagLocations[1][0], 0, worldData.flagLocations[1][1], 2);
    }

    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.uMVP, false, this.mvp);
    gl.uniform3f(this.uCamPos, camera.x, camera.z, camera.y);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);

    // Opaque / standard-blended triangles
    gl.uniform1f(this.uGridFade, 0.0);
    if (this.tris.count > 0) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        this.tris.data.subarray(0, this.tris.count * 7),
        gl.DYNAMIC_DRAW
      );
      gl.drawArrays(gl.TRIANGLES, 0, this.tris.count);
    }

    // Floor grid lines (fade alpha with distance so 1px black lines don't black out the floor before fog)
    if (this.gridLines.count > 0) {
      gl.uniform1f(this.uGridFade, 1.0);
      gl.depthMask(false);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        this.gridLines.data.subarray(0, this.gridLines.count * 7),
        gl.DYNAMIC_DRAW
      );
      gl.drawArrays(gl.LINES, 0, this.gridLines.count);
      gl.depthMask(true);
      gl.uniform1f(this.uGridFade, 0.0);
    }

    // Lines (cube outlines, wireframe projectiles)
    if (this.lines.count > 0) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        this.lines.data.subarray(0, this.lines.count * 7),
        gl.DYNAMIC_DRAW
      );
      gl.drawArrays(gl.LINES, 0, this.lines.count);
    }

    // Additive-blended CTF flag beacons
    if (this.addTris.count > 0) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        this.addTris.data.subarray(0, this.addTris.count * 7),
        gl.DYNAMIC_DRAW
      );
      gl.drawArrays(gl.TRIANGLES, 0, this.addTris.count);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }

    gl.bindVertexArray(null);
  }

  private drawGround(worldData: IFWorldData): void {
    const xlen = worldData.map.xlen;
    const ylen = worldData.map.ylen;
    const g = worldData.build_anywhere ? 0.6 : 0.4;
    this.tris.quad(
      xlen, 0, ylen,
      xlen, 0, 0,
      0, 0, 0,
      0, 0, ylen,
      g, g, g, 1
    );

    if (!worldData.build_anywhere) {
      for (const [vx, vy] of worldData.map.validList) {
        this.tris.quad(
          vx, 0.001, vy,
          vx + 1, 0.001, vy,
          vx + 1, 0.001, vy + 1,
          vx, 0.001, vy + 1,
          0.6, 0.6, 0.6, 1
        );
      }
    }

    for (let i = 0; i < xlen; i++) {
      this.gridLines.line(i, 0.002, ylen, i, 0.002, 0, 0, 0, 0, 1);
    }
    for (let i = 0; i < ylen; i++) {
      this.gridLines.line(0, 0.002, i, xlen, 0.002, i, 0, 0, 0, 1);
    }
  }

  private drawCube(x: number, y: number, z: number, desc: string): void {
    const d = desc.length === 3 ? desc : '999';
    // Exact engine.pyc drawCube: flat color (0.1 * myord(r), 0.1 * myord(g), 0.1 * myord(b))
    // inset by D = -0.002 -> [0.002, 0.998]
    const r = 0.1 * myord(d[0]);
    const g = 0.1 * myord(d[1]);
    const b = 0.1 * myord(d[2]);
    const lo = 0.002;
    const hi = 0.998;

    const x0 = x + lo, x1 = x + hi;
    const y0 = y + lo, y1 = y + hi;
    const z0 = z + lo, z1 = z + hi;

    this.tris.quad(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, r, g, b);
    this.tris.quad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, r, g, b);
    this.tris.quad(x0, y0, z0, x0, y1, z0, x0, y1, z1, x0, y0, z1, r, g, b);
    this.tris.quad(x1, y0, z0, x1, y1, z0, x1, y1, z1, x1, y0, z1, r, g, b);
    this.tris.quad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, r, g, b);
    this.tris.quad(x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1, r, g, b);

    // Exact drawCubeOutline: black 1x1x1 wireframe
    const L = this.lines;
    const ox0 = x, ox1 = x + 1;
    const oy0 = y, oy1 = y + 1;
    const oz0 = z, oz1 = z + 1;
    L.line(ox0, oy0, oz0, ox1, oy0, oz0, 0, 0, 0, 1);
    L.line(ox1, oy0, oz0, ox1, oy0, oz1, 0, 0, 0, 1);
    L.line(ox1, oy0, oz1, ox0, oy0, oz1, 0, 0, 0, 1);
    L.line(ox0, oy0, oz1, ox0, oy0, oz0, 0, 0, 0, 1);
    L.line(ox0, oy1, oz0, ox1, oy1, oz0, 0, 0, 0, 1);
    L.line(ox1, oy1, oz0, ox1, oy1, oz1, 0, 0, 0, 1);
    L.line(ox1, oy1, oz1, ox0, oy1, oz1, 0, 0, 0, 1);
    L.line(ox0, oy1, oz1, ox0, oy1, oz0, 0, 0, 0, 1);
    L.line(ox0, oy0, oz0, ox0, oy1, oz0, 0, 0, 0, 1);
    L.line(ox1, oy0, oz0, ox1, oy1, oz0, 0, 0, 0, 1);
    L.line(ox1, oy0, oz1, ox1, oy1, oz1, 0, 0, 0, 1);
    L.line(ox0, oy0, oz1, ox0, oy1, oz1, 0, 0, 0, 1);
  }

  private drawPlayer(
    wx: number, wy: number, wz: number,
    desc: string,
    flag: number,
    camThetaDeg: number
  ): void {
    const rad = (camThetaDeg * Math.PI) / 180;
    const cosT = Math.cos(rad);
    const sinT = Math.sin(rad);
    const baseY = wy - 0.05;

    const tx = (lx: number, lz: number) => wx + lx * cosT + lz * sinT;
    const tz = (lx: number, lz: number) => wz - lx * sinT + lz * cosT;

    if (flag !== 0) {
      const [fr, fg, fb] = flag === FLAG_RED ? [1, 0, 0] : [0, 0, 1];
      this.tris.tri(
        tx(-0.7, 0), baseY + 1.5, tz(-0.7, 0),
        tx(-0.7, 0), baseY + 2.3, tz(-0.7, 0),
        tx(0.7, 0), baseY + 1.9, tz(0.7, 0),
        fr, fg, fb
      );
      const [ir, ig, ib] = flag === FLAG_RED ? [1, 1, 0] : [0, 1, 1];
      this.tris.tri(
        tx(-0.55, 0.01), baseY + 1.7, tz(-0.55, 0.01),
        tx(-0.55, 0.01), baseY + 2.1, tz(-0.55, 0.01),
        tx(0.4, 0.01), baseY + 1.9, tz(0.4, 0.01),
        ir, ig, ib
      );
    }

    if (desc.length === 64) {
      const cell = 0.175;
      for (let i = 0; i < 64; i++) {
        const ch = desc[i];
        if (ch === 'x') continue;
        const [r, g, b] = SPRITE_COLORS[ch] ?? [1, 1, 1];
        const lx = (i % 8) * cell - 0.7;
        const ly = 1.4 - Math.floor(i / 8) * cell;
        this.tris.quad(
          tx(lx, 0), baseY + ly, tz(lx, 0),
          tx(lx + cell, 0), baseY + ly, tz(lx + cell, 0),
          tx(lx + cell, 0), baseY + ly - cell, tz(lx + cell, 0),
          tx(lx, 0), baseY + ly - cell, tz(lx, 0),
          r, g, b
        );
      }
    } else {
      this.tris.quad(
        tx(-0.7, 0), baseY, tz(-0.7, 0),
        tx(-0.7, 0), baseY + 1.4, tz(-0.7, 0),
        tx(0.7, 0), baseY + 1.4, tz(0.7, 0),
        tx(0.7, 0), baseY, tz(0.7, 0),
        1, 1, 1
      );
    }
  }

  private drawProjectile(x: number, y: number, z: number, desc: string): void {
    const [r, g, b] = getProjectileColorFromDesc(desc);
    const LEN = getProjectileRadiusFromDesc(desc);
    const shape = getProjectileShapeFromDesc(desc);
    const L = this.lines;

    if (shape === SHAPE_DIAMOND) {
      // Exact engine.pyc lines 201-220: wireframe diamond
      L.line(x + LEN, y, z + LEN, x + LEN, y, z - LEN, r, g, b);
      L.line(x + LEN, y, z - LEN, x - LEN, y, z - LEN, r, g, b);
      L.line(x - LEN, y, z - LEN, x - LEN, y, z + LEN, r, g, b);
      L.line(x - LEN, y, z + LEN, x + LEN, y, z + LEN, r, g, b);

      L.line(x + LEN, y, z + LEN, x, y + LEN, z, r, g, b);
      L.line(x, y + LEN, z, x + LEN, y, z - LEN, r, g, b);
      L.line(x + LEN, y, z - LEN, x, y - LEN, z, r, g, b);
      L.line(x, y - LEN, z, x + LEN, y, z + LEN, r, g, b);

      L.line(x - LEN, y, z + LEN, x, y + LEN, z, r, g, b);
      L.line(x, y + LEN, z, x - LEN, y, z - LEN, r, g, b);
      L.line(x - LEN, y, z - LEN, x, y - LEN, z, r, g, b);
      L.line(x, y - LEN, z, x - LEN, y, z + LEN, r, g, b);
    } else if (shape === SHAPE_STAR) {
      // Exact engine.pyc lines 224-243: 9-line wireframe star
      const d = LEN * 0.7;
      L.line(x + LEN, y, z, x - LEN, y, z, r, g, b);
      L.line(x, y + LEN, z, x, y - LEN, z, r, g, b);
      L.line(x, y, z + LEN, x, y, z - LEN, r, g, b);
      L.line(x + d, y + d, z, x - d, y - d, z, r, g, b);
      L.line(x, y + d, z + d, x, y - d, z - d, r, g, b);
      L.line(x + d, y, z + d, x - d, y, z - d, r, g, b);
      L.line(x + d, y - d, z, x - d, y + d, z, r, g, b);
      L.line(x, y + d, z - d, x, y - d, z + d, r, g, b);
      L.line(x + d, y, z - d, x - d, y, z + d, r, g, b);
    }
  }

  private drawFlagThing(x: number, y: number, z: number, flagColor: number): void {
    // Exact engine.pyc drawFlagThing: 1x3x1 additive-blended column
    const [r, g, b, a] =
      flagColor === FLAG_RED ? [1, 0, 0, 0.5] : [0, 0, 1, 0.7];
    const T = this.addTris;
    T.quad(x, y, z, x + 1, y, z, x + 1, y + 3, z, x, y + 3, z, r, g, b, a);
    T.quad(x, y, z + 1, x + 1, y, z + 1, x + 1, y + 3, z + 1, x, y + 3, z + 1, r, g, b, a);
    T.quad(x, y, z, x, y + 3, z, x, y + 3, z + 1, x, y, z + 1, r, g, b, a);
    T.quad(x + 1, y, z, x + 1, y + 3, z, x + 1, y + 3, z + 1, x + 1, y, z + 1, r, g, b, a);
    T.quad(x, y, z, x + 1, y, z, x + 1, y, z + 1, x, y, z + 1, r, g, b, a);
    T.quad(x, y + 3, z, x + 1, y + 3, z, x + 1, y + 3, z + 1, x, y + 3, z + 1, r, g, b, a);
  }
}
