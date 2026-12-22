// Interstar d.o.o. – 3D gradbišče ceste (Three.js, vse geometrije in teksture so proceduralne)
// Uporaba:  import { gradbisce } from './gradbisce.js';  gradbisce(document.querySelector('#gradbisce'), { logo: 'logo.webp' });
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export const DOLZINA = 48;               // trajanje zanke v sekundah
const { PI, sin, cos, abs, min, max, floor, hypot, atan2, acos } = Math;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (x, a = 0, b = 1) => min(b, max(a, x));
const lerp = (a, b, k) => a + (b - a) * k;
const ss = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k); };
const fract = x => x - floor(x);
let seed = 7;
const rnd = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + (b - a) * (seed / 2147483647); };

/* ───────────── teksture ───────────── */
const hash = (x, y, s) => fract(sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453);
function vnoise(x, y, p, s) {            // periodičen šum
  const xi = floor(x), yi = floor(y), u = x - xi, v = y - yi, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  const m = n => ((n % p) + p) % p;
  return lerp(lerp(hash(m(xi), m(yi), s), hash(m(xi + 1), m(yi), s), a), lerp(hash(m(xi), m(yi + 1), s), hash(m(xi + 1), m(yi + 1), s), a), b);
}
const fbm = (x, y, p, s, o = 4) => { let r = 0, a = .5, t = 0; for (let i = 0; i < o; i++) { r += a * vnoise(x, y, p, s + i); t += a; a *= .5; x *= 2; y *= 2; p *= 2; } return r / t; };
function stones(u, v, n, s) {            // celični šum – kamni: [razdalja do roba, id]
  const x = u * n, y = v * n, xi = floor(x), yi = floor(y); let d1 = 9, d2 = 9, id = 0;
  for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
    const cx = ((xi + i) % n + n) % n, cy = ((yi + j) % n + n) % n;
    const dx = xi + i + hash(cx, cy, s) - x, dy = yi + j + hash(cx, cy, s + 3) - y, d = dx * dx + dy * dy;
    if (d < d1) { d2 = d1; d1 = d; id = hash(cx, cy, s + 9); } else if (d < d2) d2 = d;
  }
  return [Math.sqrt(d2) - Math.sqrt(d1), id];
}
const oddih = () => new Promise(r => setTimeout(r));
async function surface(N, bump, fn, aniso) {   // fn(u,v) -> [višina, r, g, b]
  const H = new Float32Array(N * N), c = new Uint8Array(N * N * 4), nn = new Uint8Array(N * N * 4);
  for (let y = 0, i = 0; y < N; y++) { if (y % 48 === 47) await oddih(); for (let x = 0; x < N; x++, i++) {
    const [h, r, g, b] = fn(x / N, y / N); H[i] = h; c.set([clamp(r) * 255, clamp(g) * 255, clamp(b) * 255, clamp(h) * 255], i * 4);
  } }
  for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const dx = (H[y * N + (x + 1) % N] - H[y * N + (x + N - 1) % N]) * bump, dy = (H[((y + 1) % N) * N + x] - H[((y + N - 1) % N) * N + x]) * bump, l = 1 / hypot(dx, dy, 1);
    nn.set([(-dx * l * .5 + .5) * 255, (-dy * l * .5 + .5) * 255, (l * .5 + .5) * 255, 255], i * 4);
  }
  return [c, nn].map((d, k) => {
    const t = new THREE.DataTexture(d, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = aniso; if (!k) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
  });
}
function canvasTex(w, h, draw, aniso = 8) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; return t;
}

/* ───────────── graditelj delov: združi geometrije po materialih ───────────── */
class Part {
  constructor() { this.m = new Map(); }
  add(g, mat, p = [0, 0, 0], r = [0, 0, 0]) {
    g = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    g.applyMatrix4(new THREE.Matrix4().compose(V(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), V(1, 1, 1)));
    this.m.has(mat) ? this.m.get(mat).push(g) : this.m.set(mat, [g]); return this;
  }
  box(mat, w, h, d, x, y, z, b = .03, r) { b = min(b, w / 2.1, h / 2.1, d / 2.1); return this.add(b > .012 ? new RoundedBoxGeometry(w, h, d, 2, b) : new THREE.BoxGeometry(w, h, d), mat, [x, y, z], r); }
  cyl(mat, r1, h, ax, x, y, z, n = 20, r2 = r1) { return this.add(new THREE.CylinderGeometry(r2, r1, h, n), mat, [x, y, z], ax === 'x' ? [0, 0, PI / 2] : ax === 'z' ? [PI / 2, 0, 0] : [0, 0, 0]); }
  bar(mat, a, b, r = .025, n = 8) {      // cev med dvema točkama
    const A = V(...a), B = V(...b), d = B.clone().sub(A), g = new THREE.CylinderGeometry(r, r, d.length(), n);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize())); const m = A.add(B).multiplyScalar(.5); return this.add(g, mat, [m.x, m.y, m.z]);
  }
  ext(mat, pts, w, z = 0, b = .04) {     // profil v ravnini xy, izvlečen po z (sredina v z)
    const s = new THREE.Shape(pts.map(p => new THREE.Vector2(...p)));
    return this.add(new THREE.ExtrudeGeometry(s, { depth: w - 2 * b, bevelEnabled: b > 0, bevelSize: b, bevelThickness: b, bevelOffset: -b, bevelSegments: 2, curveSegments: 10 }), mat, [0, 0, z - w / 2 + b]);
  }
  build(cast = true) {
    const g = new THREE.Group();
    for (const [mat, l] of this.m) { const m = new THREE.Mesh(mergeGeometries(l), mat); m.castShadow = cast && !mat.transparent; m.receiveShadow = true; g.add(m); }
    return g;
  }
}
const grp = (...c) => { const g = new THREE.Group(); c.length && g.add(...c); return g; };

/* ───────────── glavni vstop ───────────── */
export async function gradbisce(el, { logo = 'logo.webp', kakovost = 'auto', zacetek = 0, dvig = 0 } = {}) {
  const touch = matchMedia('(pointer:coarse)').matches, still = matchMedia('(prefers-reduced-motion:reduce)').matches;
  let q = kakovost === 'auto' ? 1 : kakovost, rez = touch ? 1.25 : 1.4;      // 0 varčno · 1 srednje · 2 polno
  const renderer = new THREE.WebGLRenderer({ antialias: q < 2, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .98;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const cv = renderer.domElement; cv.style.cssText = 'display:block;width:100%;height:100%'; cv.setAttribute('aria-hidden', 'true');
  const AN = min(8, renderer.capabilities.getMaxAnisotropy());
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(38, 1, .3, 900);
  const FOG = new THREE.Color(0xccccc2); scene.fog = new THREE.FogExp2(FOG, .0042);
  const pauza = () => new Promise(r => setTimeout(r));

  /* nebo */
  const SUN = V(-.62, .5, .52).normalize();
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { s: { value: SUN }, t: { value: 0 } },
    vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 d;uniform vec3 s;uniform float t;
      float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5);}
      float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
      float f(vec2 p){float r=0.,a=.5;for(int i=0;i<6;i++){r+=a*n(p);p=p*2.03+vec2(3.1,1.7);a*=.5;}return r;}
      void main(){vec3 v=normalize(d);float y=max(v.y,0.),g=max(dot(v,s),0.);
        vec3 c=mix(vec3(.74,.76,.74),vec3(.16,.33,.62),pow(smoothstep(0.,.62,y),.62));
        c=mix(c,vec3(1.,.83,.6),.45*pow(g,5.)*(1.-y));
        vec2 p=v.xz/(y+.16)*1.25+vec2(t*.004,0.);float k=f(p),k2=f(p+s.xz*.16);
        float m=smoothstep(.46,.78,k)*smoothstep(.015,.2,y);
        c=mix(c,mix(vec3(.62,.66,.72),vec3(1.22,1.15,1.04),clamp(.55+(k-k2)*3.2,0.,1.)),m*.9);
        c+=vec3(1.,.8,.5)*(pow(g,900.)*24.+pow(g,60.)*.28);
        gl_FragColor=vec4(c,1.);}`
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(600, 32, 20), skyMat); sky.frustumCulled = false;
  { // odboj neba + topla tla za realno osvetlitev materialov
    const s = new THREE.Scene(), g = new THREE.Mesh(new THREE.CircleGeometry(500, 24), new THREE.MeshBasicMaterial({ color: 0x5d5344 })); g.rotation.x = -PI / 2; g.position.y = -3;
    s.add(sky, g); const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(s, .02, .1, 900).texture; scene.environmentIntensity = .62;
  }
  scene.add(sky);
  const sun = new THREE.DirectionalLight(0xffdcae, 4.7); sun.castShadow = true; const SM = q > 1 ? 4096 : 2048;
  sun.shadow.mapSize.set(SM, SM); sun.shadow.bias = -.0004; sun.shadow.normalBias = .035; sun.shadow.radius = 2.2;
  Object.assign(sun.shadow.camera, { left: -38, right: 38, top: 30, bottom: -30, near: 10, far: 170 }); scene.add(sun, sun.target);
  await pauza();

  /* površine */
  const T = {};
  T.gravel = await surface(512, 2.6, (u, v) => { const [e, i] = stones(u, v, 34, 1), [e2, i2] = stones(u, v, 80, 5), f = fbm(u * 6, v * 6, 6, 2), k = e > .2 ? 1 : 0, h = max(clamp(e * 1.5) * (.55 + i * .45), clamp(e2) * .42), c = (k ? .36 + i * .3 : .28 + i2 * .22) * (.72 + h * .4) + (f - .5) * .12; return [h, c * 1.05, c, c * .92]; }, AN); await pauza();
  T.asph = await surface(512, 1.5, (u, v) => { const [e, i] = stones(u, v, 90, 2), f = fbm(u * 5, v * 5, 5, 3), h = clamp(e * 1.4) * (.4 + i * .6), c = .15 + i * i * .2 * clamp(e * 2) + (f - .5) * .06; return [h, c, c, c * 1.03]; }, AN); await pauza();
  T.dirt = await surface(512, 5, (u, v) => { const f = fbm(u * 5, v * 5, 5, 4, 6), g = fbm(u * 22, v * 22, 22, 8, 3), [e, i] = stones(u, v, 26, 6), p = i > .72 ? clamp(e * 2.2) : 0, h = f * .55 + g * .28 + p * .22, c = .2 + f * .34 + g * .12; return [h, lerp(c * 1.06, .55, p * .7), lerp(c * .82, .51, p * .7), lerp(c * .6, .44, p * .7)]; }, AN); await pauza();
  T.grass = await surface(512, 4, (u, v) => { const f = fbm(u * 5, v * 5, 5, 11), g = fbm(u * 60, v * 34, 2, 13, 1), h = vnoise(u * 128, v * 90 | 0, 128, 3) * .5 + vnoise(u * 90, v * 90, 90, 5) * .5, d = ss(.55, .8, f), c = .55 + h * .7; return [h, lerp(.19, .36, d) * c, lerp(.29, .35, d) * c, .1 * c + d * .05]; }, AN); await pauza();

  /* materiali */
  // 3D šum iz ene teksture (mnogo ceneje kot računanje v senčilniku)
  const zT = (() => { const N = 256, a = new Uint8Array(N * N), d = new Uint8Array(N * N * 4); for (let i = 0; i < a.length; i++) a[i] = rnd(0, 256); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x; d[i * 4] = a[i]; d[i * 4 + 1] = a[((y + 17) % N) * N + (x + 37) % N]; d[i * 4 + 3] = 255; } const t = new THREE.DataTexture(d, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; })(), tZ = { value: zT };
  const GN = `uniform sampler2D tZ;float gN(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);vec2 u=texture2D(tZ,(i.xy+vec2(37.,17.)*i.z+f.xy+.5)/256.).rg;return mix(u.x,u.y,f.z);}
`;
  const grime = (m, a = 1) => {           // prah in umazanija na strojih, močnejša pri tleh
    m.onBeforeCompile = s => {
      s.uniforms.uG = { value: a }; s.uniforms.tZ = tZ;
      s.vertexShader = 'varying vec3 vO;varying float vH;\n' + s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvO=position;\n#ifdef USE_INSTANCING\nvH=(modelMatrix*instanceMatrix*vec4(transformed,1.)).y;\n#else\nvH=(modelMatrix*vec4(transformed,1.)).y;\n#endif');
      s.fragmentShader = 'varying vec3 vO;varying float vH;uniform float uG;\n' + GN + s.fragmentShader
        .replace('#include <color_fragment>', `#include <color_fragment>
          float gn=gN(vO*2.3)*.5+gN(vO*7.)*.3+gN(vO*24.)*.2;float gl=uG*clamp(smoothstep(2.1,.1,vH)*(.25+gn*1.1)+smoothstep(.62,.9,gn)*.22,0.,.85);
          diffuseColor.rgb=mix(diffuseColor.rgb*(.9+gn*.18),vec3(.27,.215,.15),gl);`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor+gn*.12,.95,gl);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor*=1.-gl;');
    }; m.customProgramCacheKey = () => 'grime'; return m;
  };
  const std = (color, roughness, metalness = 0, o) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...o });
  const M = {
    yel: grime(std(0xf2a900, .36, .05), .8), navy: grime(std(0x17303f, .4, .1), .8), white: grime(std(0xe4e4df, .42), .7), orange: grime(std(0xe8560c, .5), .6),
    dark: grime(std(0x1b1c1e, .6, .3), .9), steel: grime(std(0x7d7f80, .38, .85), .7), worn: grime(std(0x5b5650, .5, .8), .8), rubber: grime(std(0x17171a, .88), 1),
    chrome: std(0xe8e8e8, .12, 1), drum: grime(std(0x9b9d9e, .24, .95), .3), glass: std(0x0d161b, .06, .4, { envMapIntensity: 1.7 }),
    lamp: std(0xffffff, .2, 0, { emissive: 0xfff3d0, emissiveIntensity: 1.6 }), red: std(0xb3140d, .4, 0, { emissive: 0x500500 }), amber: std(0xff9500, .3, 0, { emissive: 0xff8a00, emissiveIntensity: 1 }),
    conc: grime(std(0xa5a29a, .92), .5), wood: grime(std(0x9a7348, .85), .5), blue: grime(std(0x1f5f9e, .5), .5), hot: null,
    skin: std(0xb98163, .7), vest: std(0xff5a00, .75, 0, { emissive: 0x5a1800, emissiveIntensity: .35 }), refl: std(0xd9dcd2, .3, .2), jean: std(0x223047, .9), boot: std(0x1d1712, .85), hat: std(0xf7f7f2, .35), hatY: std(0xffc400, .35), shirt: std(0xe04c00, .8)
  };
  const world = (m, a, b, sc) => { m.map = a; m.normalMap = b; return m; };
  M.hot = world(std(0x4a4a4d, .7), T.asph[0], T.asph[1]); M.soil = world(std(0xd2c4b2, 1), T.dirt[0], T.dirt[1]); M.stone = world(std(0xe6e0d6, 1), T.gravel[0], T.gravel[1]);

  /* teren */
  const nz = (x, z, s) => fbm(x / s + 40, z / s + 40, 4096, 3, 4);
  const rx = z => 0;                      // cesta poteka vzdolž osi x
  const height = (x, z) => {
    let h = 0; const back = max(0, -z - 27), front = max(0, z - 9);
    h += back * back * .0042 / (1 + back * .008) * (.55 + nz(x, z, 60) * .9) + ss(0, 40, back) * (nz(x, z, 26) - .5) * 7;
    h -= front * .045 * ss(0, 10, front); h += ss(0, 20, front) * (nz(x, z, 22) - .5) * 2.2;
    h += (nz(x, z, 5) - .5) * .28 * ss(4.4, 7, abs(z));
    h -= .16 * ss(5.3, 4, abs(z));
    const e = Math.exp(-(((x - 29.3) / 4.2) ** 4) - (((z + 17) / 3) ** 4)); h -= e * (1.9 + nz(x, z, 2) * .7);     // izkop
    return h;
  };
  const ground = new THREE.PlaneGeometry(560, 330, q > 1 ? 420 : 260, q > 1 ? 260 : 160); ground.rotateX(-PI / 2); ground.translate(0, 0, -105);
  { const p = ground.attributes.position; for (let i = 0; i < p.count; i++) { let x = p.getX(i), z = p.getZ(i) + 105; x = Math.sign(x) * (abs(x) / 280) ** 1.7 * 280; z = Math.sign(z) * (abs(z) / 165) ** 1.6 * (z > 0 ? 60 : 270); p.setX(i, x); p.setZ(i, z); p.setY(i, height(x, z)); } ground.computeVertexNormals(); }
  const gMat = std(0xffffff, .97);
  gMat.onBeforeCompile = s => {
    Object.assign(s.uniforms, { tZ, tG: { value: T.grass[0] }, tD: { value: T.dirt[0] }, tDn: { value: T.dirt[1] }, tGn: { value: T.grass[1] }, tS: { value: T.gravel[0] }, tSn: { value: T.gravel[1] } });
    s.vertexShader = 'varying vec3 vW,vWn;\n' + s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvW=transformed;vWn=normal;');
    s.fragmentShader = 'varying vec3 vW,vWn;uniform sampler2D tG,tD,tDn,tGn,tS,tSn;\n' + GN + s.fragmentShader
      .replace('#include <map_fragment>', `vec2 w=vW.xz;float n1=gN(vec3(w*.16,1.)),n2=gN(vec3(w*.9,2.)),n3=gN(vec3(w*.035,5.));
        float ed=(n1-.5)*7.+(n2-.5)*2.;
        float site=smoothstep(-28.,-25.,w.y+ed*.6)*smoothstep(8.6,6.2,w.y+ed*.45);
        float hard=smoothstep(-13.,-11.,w.y+ed*.25)*smoothstep(6.,4.8,w.y+ed*.12)*.9;
        // vzorči samo površine, ki so na tem mestu res vidne
        vec2 gx=dFdx(w),gy=dFdy(w);vec3 cg=vec3(0.),cd=vec3(0.),cs=vec3(0.),nG=vec3(.5,.5,1.),nD=nG;
        if(site<.99){cg=1.45*textureGrad(tG,w*.22,gx*.22,gy*.22).rgb*mix(.75,1.25,textureGrad(tG,w*.031,gx*.031,gy*.031).g*2.6)*mix(vec3(.82,.95,.8),vec3(1.25,1.1,.8),n3);nG=textureGrad(tGn,w*.22,gx*.22,gy*.22).xyz;}
        if(site>.01){cd=textureGrad(tD,w*.19,gx*.19,gy*.19).rgb;cd=mix(vec3(dot(cd,vec3(.33))),cd,.62)*1.45*(.85+.3*n2);
          if(hard<.89)nD=textureGrad(tDn,w*.19,gx*.19,gy*.19).xyz;
          if(hard>.01){cs=textureGrad(tS,w*.55,gx*.55,gy*.55).rgb*vec3(1.4,1.3,1.14);nD=mix(nD,textureGrad(tSn,w*.55,gx*.55,gy*.55).xyz,hard);}}
        float tr=0.;for(int i=0;i<2;i++){float c=-8.5+(i==0?-1.05:1.05)+(n3-.5)*.8;tr=max(tr,smoothstep(.55,.2,abs(w.y-c)));}
        float ribs=.5+.5*sin(w.x*21.+sin(w.y*9.));
        vec3 c=mix(cd,mix(cd,cs,.75),hard);c*=1.-tr*(.3+.16*ribs);
        float pit=smoothstep(-.35,-1.1,vW.y)*step(abs(w.y+17.),6.);c=mix(c,cd*vec3(.62,.55,.5),pit);
        c*=.82+.36*n1;diffuseColor.rgb=mix(cg,c,site)*mix(1.,.5,smoothstep(-28.,-33.,w.y+ed*.3));`)
      .replace('#include <normal_fragment_maps>', `vec3 tn=mix(nG,nD,site)*2.-1.;tn.xy*=1.1*(1.-tr*.4);normal=normalize(mat3(viewMatrix)*(normalize(vWn)+vec3(tn.x,tn.z-1.,tn.y)));`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(.95,.9-tr*.2,site);');
  };
  { const m = new THREE.Mesh(ground, gMat); m.receiveShadow = true; m.renderOrder = 2; scene.add(m); }
  { // oddaljeni grebeni
    for (const [z, a, b, c] of [[-300, 34, 42, 0x3c4a3c], [-400, 62, 70, 0x4d5c5e], [-500, 95, 110, 0x6d7d88]]) {
      const g = new THREE.PlaneGeometry(1300, 1, 260, 14), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { const x = p.getX(i), k = p.getY(i) + .5, r = a * .35 + b * fbm(x / 170 + 50, z, 999, 6, 6) * 1.15; p.setY(i, k * r - 6); p.setZ(i, z - k * 60 + fbm(x / 30 + 60, k * 5 + 9, 999, 8) * 30); }
      g.computeVertexNormals(); scene.add(new THREE.Mesh(g, std(c, 1)));
    }
  }
  await pauza();

  /* cesta: tampon + asfalt, ki nastaja */
  const R = { uP: { value: -20 }, uR: { value: new THREE.Vector2(-30, -30) }, uL: { value: -40 } };
  const slab = (w, h, y, mat, x0 = -150, x1 = 150) => { const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, h, w, 1, 1, 1), mat); m.position.set((x0 + x1) / 2, y - h / 2, 0); m.receiveShadow = true; scene.add(m); return m; };
  const roadShader = (m, asphalt) => {
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, R, { tZ, tA: { value: asphalt ? T.asph[0] : T.gravel[0] }, tN: { value: asphalt ? T.asph[1] : T.gravel[1] } });
      s.vertexShader = 'varying vec3 vW;\n' + s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvW=(modelMatrix*vec4(transformed,1.)).xyz;');
      s.fragmentShader = 'varying vec3 vW;uniform sampler2D tA,tN;uniform float uP,uL;uniform vec2 uR;\n' + GN + s.fragmentShader
        .replace('#include <map_fragment>', asphalt ? `if(vW.x>uP)discard;vec2 w=vW.xz;float n1=gN(vec3(w*.35,1.)),n2=gN(vec3(w*3.,2.)),n4=gN(vec3(w*40.,2.));
          float rf=w.y>0.?uR.y:uR.x;float rolled=smoothstep(.12,-.12,w.x-rf);float wet=rolled*smoothstep(-7.,0.,w.x-rf);
          float cold=smoothstep(0.,-30.,w.x-uP);
          vec3 c=mix(texture2D(tA,w*.55).rgb,texture2D(tA,w.yx*.13+.3).rgb,.35);c*=mix(.42,.95,rolled*(.45+.55*cold))*(.86+.28*n1);c*=1.-wet*.3;
          c*=1.-.35*smoothstep(.035,.0,abs(w.y))*(1.-.5*n2);
          float ln=0.,az=abs(w.y);ln=max(ln,smoothstep(.075,.06,abs(az-3.2)));
          ln=max(ln,smoothstep(.075,.06,az)*step(fract(w.x/6.),.5));
          ln*=step(w.x,uL)*smoothstep(.12,.4,n4+.25*n2);
          c=mix(c,vec3(.83,.83,.8),ln*.93);diffuseColor.rgb=c;` : `vec2 w=vW.xz;float n1=gN(vec3(w*.3,1.)),n2=gN(vec3(w*1.4,2.)),rolled=0.,wet=0.,ln=0.;
          vec3 c=mix(texture2D(tA,w*.62).rgb,texture2D(tA,w.yx*.17).rgb,.3)*vec3(1.5,1.43,1.3);float tr=smoothstep(.5,.2,abs(abs(w.y+sin(w.x*.05)*.3)-1.05));c*=(.86+.26*n1)*(1.-tr*.2);diffuseColor.rgb=c;`)
        .replace('#include <normal_fragment_maps>', `if(vNormal.y>-2.){vec3 tn=texture2D(tN,w*${asphalt ? '.55' : '.62'}).xyz*2.-1.;tn.xy*=${asphalt ? 'mix(1.6,.45,rolled)*(1.-ln*.6)' : '1.2'};if(dot(normal,viewMatrix[1].xyz)>.5)normal=normalize(mat3(viewMatrix)*vec3(tn.x,tn.z,tn.y));}`)
        .replace('#include <roughnessmap_fragment>', asphalt ? '#include <roughnessmap_fragment>\nroughnessFactor=mix(.92,.74,rolled)-wet*.34*n1-ln*.15;' : '#include <roughnessmap_fragment>');
    }; m.customProgramCacheKey = () => 'road' + asphalt; return m;
  };
  { const g = new THREE.PlaneGeometry(300, 1, 1, 3); g.rotateX(-PI / 2); [-5.8, -4.5, 4.5, 5.8].forEach((z, j) => { for (let i = 0; i < 2; i++) { g.attributes.position.setZ(j * 2 + i, z); g.attributes.position.setY(j * 2 + i, abs(z) > 5 ? -.3 : .02); } }); g.computeVertexNormals(); const m = new THREE.Mesh(g, roadShader(std(0xffffff, .96), false)); m.receiveShadow = true; scene.add(m); }
  const aM = roadShader(std(0xffffff, .9), true); aM.side = THREE.DoubleSide; slab(7, .1, .12, aM, -150, 60);
  { // robniki
    const p = new Part(); for (let x = -70; x < 70; x += 1) for (const z of [-3.62, 3.62]) p.box(M.conc, .985, .34, .16, x + rnd(-.004, .004), .1 + rnd(-.004, .004), z, .018); scene.add(p.build());
  }

  /* logotip */
  const lt = await new THREE.TextureLoader().loadAsync(logo); lt.colorSpace = THREE.SRGBColorSpace; lt.anisotropy = AN;
  const lMat = std(0xffffff, .5, 0, { map: lt, transparent: true, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false }), LA = 1466 / 415;
  const decal = (w, x, y, z, ry = 0, text = false) => { // text = samo napis brez pajka
    const u0 = text ? .383 : 0, g = new THREE.PlaneGeometry(w, w / LA / (1 - u0)), uv = g.attributes.uv; for (let i = 0; i < 4; i++) uv.setX(i, lerp(u0, 1, uv.getX(i)));
    const m = new THREE.Mesh(g, lMat); m.position.set(x, y, z); m.rotation.y = ry; m.receiveShadow = true; m.renderOrder = 2; return m;
  };

  /* kolesa in gosenice */
  const wheelGeo = (r, w, rim) => {
    const p = new Part(), pr = [[r * .55, -w / 2], [r * .8, -w / 2], [r * .95, -w * .44], [r, -w * .3], [r, w * .3], [r * .95, w * .44], [r * .8, w / 2], [r * .55, w / 2]].map(a => new THREE.Vector2(...a));
    p.add(new THREE.LatheGeometry(pr, 36), M.rubber, [0, 0, 0], [PI / 2, 0, 0]);
    for (let i = 0; i < 30; i++) { const a = i / 30 * PI * 2; for (const s of [-1, 1]) p.box(M.rubber, .05, .03, w * .4, cos(a) * r, sin(a) * r, s * w * .22, 0, [0, s * .3, a + PI / 2]); }
    p.cyl(rim, r * .56, w * .5, 'z', 0, 0, 0, 28).cyl(M.dark, r * .4, w * .72, 'z', 0, 0, 0, 24).cyl(rim, r * .2, w * .96, 'z', 0, 0, 0, 16);
    for (let i = 0; i < 10; i++) { const a = i / 10 * PI * 2; p.cyl(M.chrome, .022, w * .8, 'z', cos(a) * r * .31, sin(a) * r * .31, 0, 6); } return p;
  };
  function track(L, r, w, shoe = .17) {   // vrne skupino z gosenico; .premik(m) jo zavrti
    const per = 2 * L + 2 * PI * r, n = floor(per / shoe), st = per / n, p = new Part();
    p.box(M.dark, shoe * .93, .05, w, 0, 0, 0, .012).box(M.worn, shoe * .22, .06, w * .98, .03, .04, 0, 0);
    const parts = p.build().children.map(c => { const m = new THREE.InstancedMesh(c.geometry, c.material, n); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; return m; });
    const b = new Part(), rs = floor(L / (r * 1.05)); b.ext(M.dark, [[-L / 2, -r * .45], [L / 2, -r * .45], [L / 2, r * .5], [-L / 2, r * .5]], w * .55, 0, .03);
    for (const x of [-L / 2, L / 2]) b.cyl(M.worn, r * .86, w * .5, 'z', x, 0, 0, 24).cyl(M.dark, r * .4, w * .62, 'z', x, 0, 0, 16); for (let i = 0; i < rs; i++) b.cyl(M.worn, r * .34, w * .7, 'z', lerp(-L / 2 + r * .9, L / 2 - r * .9, i / (rs - 1)), -r * .6, 0, 14);
    const g = grp(b.build(), ...parts), o = new THREE.Object3D();
    g.premik = d => { for (let i = 0; i < n; i++) { let s = (((i * st - d) % per) + per) % per, x, y, a; if (s < L) { x = L / 2 - s; y = r; a = PI; x = -L / 2 + s; a = 0; } else if (s < L + PI * r) { const k = (s - L) / r; x = L / 2 + sin(k) * r; y = cos(k) * r; a = -k; } else if (s < 2 * L + PI * r) { x = L / 2 - (s - L - PI * r); y = -r; a = PI; } else { const k = (s - 2 * L - PI * r) / r; x = -L / 2 - sin(k) * r; y = -cos(k) * r; a = PI - k; } o.position.set(x, y, 0); o.rotation.z = a; o.updateMatrix(); for (const m of parts) m.setMatrixAt(i, o.matrix); } for (const m of parts) m.instanceMatrix.needsUpdate = true; };
    g.premik(0); return g;
  }
  const inst = (list, part) => { const t = part.build().children.map(c => { const m = new THREE.InstancedMesh(c.geometry, c.material, list.length); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; const o = new THREE.Object3D(); list.forEach(([x, y, z, r = 0, s = 1], i) => { o.position.set(x, y, z); o.rotation.set(0, r, 0); o.scale.setScalar(s); o.updateMatrix(); m.setMatrixAt(i, o.matrix); }); return m; }); return grp(...t); };
  // hidravlični valj med dvema točkama v ravnini xy
  const ram = (r, len) => { const a = new Part().cyl(M.yel, r, len, 'x', len / 2, 0, 0, 16).cyl(M.dark, r * 1.12, .08, 'x', len, 0, 0, 16).cyl(M.steel, r * .9, r * 2.4, 'z', 0, 0, 0, 12).build(), b = new Part().cyl(M.chrome, r * .55, len, 'x', -len / 2, 0, 0, 14).cyl(M.steel, r * .9, r * 2.4, 'z', 0, 0, 0, 12).build(), g = grp(a, b); g.med = (x1, y1, x2, y2) => { const k = atan2(y2 - y1, x2 - x1); a.position.set(x1, y1, 0); b.position.set(x2, y2, 0); a.rotation.z = b.rotation.z = k; }; return g; };

  /* ── bager ── */
  function excavator() {
    const L = 3.1, tr = [-1.12, 1.12].map(z => { const t = track(L, .42, .58); t.position.set(0, .45, z); return t; });
    const u = new Part().box(M.dark, 2.2, .42, 1.8, 0, .62, 0, .08).cyl(M.worn, .72, .22, 'y', 0, .95, 0, 32);
    const h = new Part();                 // nadgradnja
    h.box(M.dark, 3.7, .2, 2.5, -.5, 1.13, 0, .05).ext(M.yel, [[-2.75, 1.2], [-2.55, 1.05], [-1.6, 1.05], [-1.6, 2.15], [-2.4, 2.15], [-2.75, 1.95]], 2.6, 0, .13);
    h.box(M.yel, 1.75, .86, 2.5, -.8, 1.65, 0, .1).box(M.yel, 1.3, .16, 1.5, -.95, 2.13, .25, .06).box(M.yel, 1.35, .75, .85, .75, 1.6, .82, .07);
    for (let i = 0; i < 4; i++) h.box(M.dark, .06, .42, .02, -.42 + i * .12, 1.72, 1.262, 0).box(M.dark, .06, .42, .02, -.42 + i * .12, 1.72, -1.262, 0);
    h.cyl(M.dark, .07, .55, 'y', -1.55, 2.45, .5, 14).cyl(M.steel, .05, .15, 'y', -1.55, 2.76, .5, 12);
    h.bar(M.dark, [-1.7, 2.2, -1.15], [.1, 2.2, -1.15]).bar(M.dark, [-1.7, 1.95, -1.15], [-1.7, 2.2, -1.15]).bar(M.dark, [.1, 1.95, -1.15], [.1, 2.2, -1.15]);
    h.bar(M.dark, [.2, 2.45, 1.2], [1.35, 2.45, 1.2]).bar(M.dark, [.2, 1.95, 1.2], [.2, 2.45, 1.2]).bar(M.dark, [1.35, 1.95, 1.2], [1.35, 2.45, 1.2]);
    // kabina (levo, -z)
    const c0 = [[.02, 1.2], [1.5, 1.2], [1.62, 1.75], [1.42, 2.85], [1.2, 2.98], [.02, 2.98]];
    h.ext(M.dark, c0, .98, -.76, .07).ext(M.glass, [[.2, 1.95], [1.44, 1.95], [1.3, 2.8], [.2, 2.8]], 1.0, -.76, .01).box(M.dark, .06, 1.1, 1.01, .72, 2.35, -.76, 0);
    h.add(new THREE.BoxGeometry(.02, 1.05, .8), M.glass, [1.535, 2.28, -.76], [0, 0, .185]).box(M.glass, .8, .02, .7, .6, 2.99, -.76, 0).box(M.yel, 1.3, .07, 1.02, .66, 3.02, -.76, .03);
    h.box(M.lamp, .05, .1, .16, 1.33, 3.07, -.45, .01).box(M.lamp, .05, .1, .16, 1.33, 3.07, -1.05, .01).cyl(M.amber, .06, .14, 'y', .2, 3.13, -.76, 12);
    h.box(M.dark, .5, .9, .12, .35, 1.45, .28, .03).box(M.dark, .5, .9, .12, .35, 1.45, -.18, .03);
    const H = h.build(); H.add(decal(1.15, -1.08, 1.72, 1.262, 0, true), decal(1.15, -1.08, 1.72, -1.262, PI, true));
    const A = V(.55, 1.55, .05), LB = 5.1, LS = 2.75;
    const boom = grp(new Part().ext(M.yel, [[-.22, -.15], [.1, -.24], [2.1, .75], [3.1, .72], [5.12, -.16], [5.28, .05], [5.1, .2], [3, 1.32], [1.95, 1.34], [-.2, .26]], .44, 0, .05).cyl(M.steel, .13, .62, 'z', 0, 0, 0, 16).cyl(M.steel, .1, .6, 'z', LB, 0, 0, 16).box(M.yel, .5, .3, .3, 2.3, 1.42, 0, .04).bar(M.dark, [.2, .35, .15], [1.9, 1.4, .15], .025).bar(M.dark, [2.1, 1.42, .15], [4.9, .32, .15], .025).build());
    boom.add(decal(1.5, 3.55, .66, .232, 0, true), decal(1.5, 3.55, .66, -.232, PI, true)); boom.children.slice(-2).forEach((d, i) => d.rotation.z = i ? .43 : -.43);
    const stick = grp(new Part().ext(M.yel, [[-.85, .1], [-.75, -.08], [0, -.2], [2.8, -.12], [2.85, .1], [.1, .3], [-.7, .3]], .34, 0, .04).cyl(M.steel, .09, .5, 'z', LS, 0, 0, 14).build()); stick.position.set(LB, 0, 0);
    const bp = new Part(), arc = [[-.12, .12], [.1, .2], [.62, .08], [.98, -.35], [1.02, -.85], [.72, -1.22], [.2, -1.35]], inn = arc.map(([x, y]) => [x * .93 - .02, y * .94 - .02]).reverse();
    bp.ext(M.worn, [...arc, ...inn], 1.15, 0, .0); for (const z of [-.58, .58]) bp.ext(M.worn, [[-.12, .1], ...arc.slice(1), [-.02, -.6]], .045, z, .01); for (let i = 0; i < 5; i++) bp.ext(M.steel, [[.3, -1.38], [.26, -1.28], [-.06, -1.42], [-.05, -1.45]], .1, -.46 + i * .23, .008);
    bp.cyl(M.steel, .08, .5, 'z', 0, 0, 0, 14).box(M.worn, .3, .3, .06, .02, .05, .2, .02).box(M.worn, .3, .3, .06, .02, .05, -.2, .02);
    const load = new THREE.Mesh(new THREE.SphereGeometry(.5, 18, 12), M.soil); load.scale.set(.9, 1, 1.05); load.position.set(.42, -.62, 0); load.castShadow = true; { const p = load.geometry.attributes.position; for (let i = 0; i < p.count; i++) { const k = 1 + .22 * (hash(floor(p.getX(i) * 7), floor(p.getY(i) * 7) + floor(p.getZ(i) * 7) * 3, 4) - .5); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); } load.geometry.computeVertexNormals(); }
    const bucket = grp(bp.build(), load); bucket.position.set(LS, 0, 0); stick.add(bucket);
    const r1 = [-.36, .36].map(z => { const r = ram(.085, 1.75); r.position.z = z; return r; }), r2 = ram(.09, 1.75), r3 = ram(.075, 1.2); r2.position.y = 0; boom.add(r2); stick.add(r3);
    const link = new Part().box(M.dark, .5, .08, .3, .25, 0, 0, .02).build(); stick.add(link);
    const arm = grp(boom, ...r1); boom.add(stick); arm.position.copy(A); H.add(arm); H.position.y = 0;
    const g = grp(u.build(), ...tr, H);
    // tarča: r (doseg), h (višina zgloba žlice), b (kot žlice)
    g.pose = (sw, r, hh, b, full) => {
      H.rotation.y = sw; const x = r - A.x, y = hh - A.y, d = min(hypot(x, y), LB + LS - .02), k = atan2(y, x), a1 = acos(clamp((LB * LB + d * d - LS * LS) / (2 * LB * d), -1, 1)), a2 = acos(clamp((LB * LB + LS * LS - d * d) / (2 * LB * LS), -1, 1));
      const bo = k + a1, st = a2 - PI; boom.rotation.z = bo; stick.rotation.z = st; bucket.rotation.z = b - bo - st; load.scale.setScalar(max(.001, full)); load.visible = full > .02;
      const c = cos(bo), s = sin(bo), px = 2.15, py = .85; r1.forEach(q => q.med(.45, -.5, px * c - py * s, px * s + py * c));
      const cs = cos(st), sn = sin(st); r2.med(2.35, 1.5, LB + -.75 * cs - .2 * sn, -.75 * sn + .2 * cs);
      const bz = bucket.rotation.z, qx = LS + .3 * cos(bz) - .14 * sin(bz), qy = .3 * sin(bz) + .14 * cos(bz), lx = LS - .35, ly = .1, mx = (qx + lx) / 2 + .05, my = max(qy, ly) + .3; r3.med(.15, .42, mx, my); link.position.set(mx, my, 0); link.rotation.z = atan2(qy - my, qx - mx);
    };
    g.tip = () => bucket.localToWorld(V(.3, -1, 0)); g.gosenice = tr; return g;
  }

  /* ── tovornjak prekucnik (4 osi) ── */
  const whG = wheelGeo(.52, .34, M.steel);
  function truck(cabM, bedM) {
    const g = new THREE.Group(), ch = new Part(), ax = [1.25, 2.6, 5.45, 7.35];
    for (const z of [-.42, .42]) ch.box(M.dark, 8, .28, .1, 4.2, .98, z, .02); for (const x of ax) ch.cyl(M.dark, .09, 2, 'z', x, .54, 0, 12).box(M.dark, .4, .34, .4, x, .54, 0, .1);
    ch.cyl(M.steel, .3, 1.2, 'x', 4.05, .82, .95, 24).box(M.dark, 1.1, .55, .5, 4.05, .8, -.95, .06).box(M.dark, .12, .16, 2.3, .15, .68, 0, .03);
    for (const x of [ax[0], ax[1]]) for (const z of [-1, 1]) ch.add(new THREE.CylinderGeometry(.62, .62, .5, 20, 1, true, -PI / 2.3, PI / 1.15), M.dark, [x, .55, z], [PI / 2, 0, 0]);
    for (const z of [-.95, .95]) ch.box(M.red, .05, .14, .34, .08, .78, z, .015).box(M.dark, .04, .45, .5, .5, .42, z, 0);
    // kabina
    const c = ch, prof = [[6.62, 1], [8.72, 1], [8.8, 1.7], [8.62, 2.9], [8.3, 3.12], [6.62, 3.18]];
    c.ext(cabM, prof, 2.42, 0, .1).add(new THREE.BoxGeometry(.03, .98, 2.12), M.glass, [8.72, 2.3, 0], [0, 0, .149]).box(M.dark, .5, .1, 2.2, 8.62, 2.98, 0, .04, [0, 0, -.1]);
    for (const z of [-1, 1]) {
      c.ext(M.glass, [[7.2, 1.92], [8.5, 1.92], [8.42, 2.7], [7.2, 2.7]], .02, z * 1.212, .004).box(M.dark, .02, 1.75, .012, 7.12, 1.95, z * 1.212, 0).box(M.dark, 1.5, .02, .012, 7.88, 1.12, z * 1.212, 0).box(M.dark, .22, .05, .04, 7.3, 1.72, z * 1.22, .01);
      c.box(M.dark, .16, .5, .24, 8.72, 2.35, z * 1.42, .05).box(M.dark, .16, .24, .22, 8.72, 2.0, z * 1.42, .04).bar(M.dark, [8.6, 2.62, z * 1.15], [8.72, 2.6, z * 1.42], .02);
      c.box(M.lamp, .08, .2, .42, 8.86, .92, z * .88, .03).box(M.amber, .08, .1, .1, 8.87, 1.1, z * 1.08, .02).box(M.steel, .5, .05, .3, 7.35 + .85, .42, z * 1.02, .01).box(M.steel, .4, .05, .24, 8.2, .75, z * 1.08, .01);
      c.add(new THREE.CylinderGeometry(.64, .64, .52, 22, 1, true, -PI / 2, PI), M.dark, [7.35, .56, z * .98], [PI / 2, 0, 0]).add(new THREE.CylinderGeometry(.64, .64, .5, 22, 1, true, -PI / 2, PI), M.dark, [5.45, .56, z], [PI / 2, 0, 0]);
    }
    c.box(M.dark, .16, .5, 2.44, 8.78, .72, 0, .06).box(M.dark, .06, .62, 1.7, 8.79, 1.42, 0, .03); for (let i = 0; i < 5; i++) c.box(M.steel, .05, .035, 1.6, 8.83, 1.2 + i * .11, 0, .01);
    c.cyl(M.amber, .08, .16, 'y', 7.6, 3.27, .75, 14).cyl(M.amber, .08, .16, 'y', 7.6, 3.27, -.75, 14).cyl(M.steel, .07, 2.1, 'y', 6.45, 2.2, .95, 14); for (let i = 0; i < 4; i++) c.box(M.lamp, .06, .1, .16, 8.45, 3.2, -.6 + i * .4, .02);
    const C = ch.build(); C.add(decal(1.5, 7.85, 1.45, 1.235), decal(1.5, 7.85, 1.45, -1.235, PI)); g.add(C);
    const whs = []; for (const x of ax) for (const z of [-1.03, 1.03]) { const w = whG.build(); w.position.set(x, .54, z); g.add(w); whs.push(w); }
    // keson
    const b = new Part(), W = 1.24; b.box(bedM, 6.3, .1, 2.4, 3, .1, 0, .02);
    for (const z of [-W, W]) { b.box(bedM, 6.3, 1.4, .07, 3, .8, z, .02).box(bedM, 6.4, .12, .14, 3, 1.52, z, .03); for (let i = 0; i < 9; i++) if (i < 2 || i > 6) b.box(bedM, .09, 1.36, .07, .0 + i * .76, .78, z * 1.045, .02); b.box(bedM, 6.3, .1, .12, 3, .16, z * 1.03, .02); }
    b.box(bedM, .08, 1.5, 2.45, 6.12, .85, 0, .02).box(bedM, .95, .06, 2.4, 6.55, 1.62, 0, .02, [0, 0, .12]).box(M.dark, 5.6, .16, .7, 3, -.02, 0, .02);
    const gate = new Part().box(bedM, .07, 1.35, 2.4, 0, -.68, 0, .02).box(bedM, .1, .1, 2.4, -.03, -.1, 0, .02).box(bedM, .1, .1, 2.4, -.03, -1.2, 0, .02).build(); gate.position.set(-.16, 1.5, 0);
    const heap = new THREE.Mesh(new THREE.PlaneGeometry(6.1, 2.36, 40, 18), M.soil); heap.geometry.rotateX(-PI / 2); heap.receiveShadow = heap.castShadow = true; const hp = heap.geometry.attributes.position, h0 = []; for (let i = 0; i < hp.count; i++) { const x = hp.getX(i) / 3.05, z = hp.getZ(i) / 1.18; h0.push((1 - x ** 4) * (1 - abs(z) ** 2.2) * .75 + (fbm(x * 4 + 9, z * 3 + 9, 99, 5) - .5) * .35); } heap.position.set(3, .2, 0);
    const bed = grp(b.build(), gate, heap); bed.add(decal(3.6, 3, .84, W + .045), decal(3.6, 3, .84, -W - .045, PI)); bed.position.set(.35, 1.25, 0); g.add(bed);
    const cyl = ram(.13, 1.3); g.add(cyl);
    g.keson = (a, full, mat, slide = 0) => { bed.rotation.z = a; gate.rotation.z = -a * 1.25; heap.material = mat; const kk = Math.round(full * 60) + Math.round(slide * 60) * 1000; if (kk !== g.kk) { g.kk = kk; for (let i = 0; i < hp.count; i++) { const x = hp.getX(i) / 6.1 + .5; hp.setY(i, max(.0, full * 1.05 + h0[i] * min(1, full * 1.6) - slide * max(0, x - .12) * 1.5)); } hp.needsUpdate = true; heap.geometry.computeVertexNormals(); } cyl.med(5.6, 1.05, .35 + 5.7 * cos(a) - .05 * sin(a), 1.25 + 5.7 * sin(a)); cyl.visible = a > .02; };
    g.kolesa = d => { for (const w of whs) w.rotation.z = -d / .54; }; return g;
  }

  /* ── finišer ── */
  function paver() {
    const p = new Part(), tr = [-1, 1].map(z => { const t = track(2.9, .4, .4, .15); t.position.set(3.1, .42, z * 1.02); return t; });
    p.box(M.dark, 3.9, .5, 1.6, 3.1, .75, 0, .05).ext(M.yel, [[1.6, .95], [4.35, .95], [4.35, 1.75], [3.9, 1.95], [1.6, 1.95]], 2.5, 0, .09).box(M.navy, 2.6, .16, 2.54, 3, 1.02, 0, .03);
    for (let i = 0; i < 9; i++) for (const z of [-1.262, 1.262]) p.box(M.dark, .05, .4, .02, 3.3 + i * .1, 1.5, z, 0);
    // zalogovnik
    for (const z of [-1, 1]) { p.add(new RoundedBoxGeometry(1.9, .08, 1.15, 2, .03), M.yel, [5.35, 1.12, z * .98], [-z * .75, 0, 0]).box(M.yel, 1.9, .5, .08, 5.35, 1.6, z * 1.42, .03).box(M.dark, .1, .3, .1, 6.3, .9, z * .9, .02); p.cyl(M.steel, .12, .7, 'z', 6.42, .52, z * .62, 16); }
    p.box(M.dark, 1.9, .12, 1.1, 5.35, .72, 0, .03).box(M.dark, .14, .22, 2.1, 6.3, .55, 0, .04);
    // upravljalska ploščad in streha
    p.box(M.dark, 1.5, .06, 2.4, 2.2, 1.99, 0, .01); for (const z of [-.75, .75]) p.box(M.dark, .5, .14, .5, 2, 2.35, z, .05).box(M.dark, .14, .6, .5, 1.74, 2.68, z, .05).box(M.dark, .25, .3, .3, 2, 2.15, z, .02);
    p.box(M.dark, .25, .5, 1.5, 2.85, 2.3, 0, .05, [0, 0, .3]).bar(M.dark, [2.75, 2.5, .55], [2.6, 2.72, .55], .02).add(new THREE.TorusGeometry(.19, .02, 8, 24), M.dark, [2.58, 2.74, .55], [0, PI / 2 - .4, 0]);
    for (const x of [1.55, 3.4]) for (const z of [-1.12, 1.12]) p.bar(M.dark, [x, 1.95, z], [x, 3.55, z], .035); p.box(M.yel, 2.7, .09, 2.75, 2.45, 3.6, 0, .04).box(M.dark, 2.5, .05, 2.5, 2.45, 3.54, 0, .02);
    p.cyl(M.dark, .08, 1, 'y', 3.75, 2.4, -.7, 14).cyl(M.amber, .08, .15, 'y', 3.5, 3.72, .9, 12); for (const z of [-1.1, 1.1]) p.box(M.lamp, .08, .12, .2, 3.8, 3.5, z, .02).box(M.lamp, .08, .12, .2, 1.1, 3.5, z, .02);
    for (const z of [-1.2, 1.2]) { p.bar(M.dark, [1.6, 2, z], [1.6, 2.9, z], .02).bar(M.dark, [1.6, 2.9, z], [2.7, 2.9, z], .02).bar(M.dark, [2.7, 2, z], [2.7, 2.9, z], .02); p.ext(M.yel, [[.35, .3], [.55, .22], [3.6, .75], [3.6, .95], [.6, .62]], .14, z * 1.13, .02); }
    // razdelilni polž in gladilna deska
    p.cyl(M.steel, .07, 6.6, 'x', 0, 0, 0, 10); { const l = p.m.get(M.steel).pop(); l.rotateY(PI / 2); l.translate(.95, .42, 0); p.m.get(M.steel).push(l); }
    p.box(M.yel, .5, .42, 6.96, .38, .42, 0, .05).box(M.dark, .62, .1, 7, .36, .19, 0, .02).box(M.steel, .42, .04, 6.9, -.1, .52, 0, 0).box(M.dark, .1, .3, 6.9, .66, .55, 0, .02);
    for (const z of [-3.52, 3.52]) p.box(M.yel, 1.35, .55, .06, .7, .42, z, .02).box(M.dark, .3, .4, .1, .4, .95, z * .93, .03).bar(M.dark, [.4, .6, z * .93], [.4, 1.1, z * .93], .025);
    for (let i = -3; i <= 3; i++) if (abs(i) > 0) p.bar(M.dark, [.2, .6, i * 1.12], [.2, 1.45, i * 1.12], .02); for (const s of [-1, 1]) for (const y of [1.05, 1.45]) p.bar(M.dark, [.2, y, s * 1.12], [.2, y, s * 3.36], .02);
    for (let i = 0; i < 14; i++) p.box(i % 2 ? M.white : M.red, .02, .16, .496, .118, .5, -3.23 + i * .497, 0);
    const G = grp(p.build(), ...tr); G.add(decal(1.55, 2.4, 1.48, 1.268, 0, true), decal(1.55, 2.4, 1.48, -1.268, PI, true)); for (const s of [1, -1]) { const d = decal(2.3, 1.085 , 3.6, 0, -PI / 2); if (s > 0) { d.position.y = 3.25; const bg = new THREE.Mesh(new THREE.PlaneGeometry(2.45, .72), M.white); bg.position.set(1.09, 3.25, 0); bg.rotation.y = -PI / 2; bg.castShadow = true; G.add(bg, d); } }
    // kupa vroče mase pred desko + v zalogovniku
    const h1 = new THREE.PlaneGeometry(.7, 6.7, 8, 70); h1.rotateX(-PI / 2); { const a = h1.attributes.position; for (let i = 0; i < a.count; i++) { const x = a.getX(i) / .35; a.setY(i, (1 - x * x) * (.32 + .12 * fbm(a.getZ(i) * 2 + 40, x + 9, 99, 4)) + (fbm(a.getZ(i) * 9 + 90, x * 3 + 9, 999, 7) - .5) * .08); } h1.computeVertexNormals(); }
    const m1 = new THREE.Mesh(h1, M.hot); m1.position.set(.98, .06, 0); const h2 = new THREE.PlaneGeometry(1.8, 2.3, 22, 24); h2.rotateX(-PI / 2); { const a = h2.attributes.position; for (let i = 0; i < a.count; i++) { const x = a.getX(i), z = a.getZ(i); a.setY(i, .5 * Math.exp(-x * x - z * z * .8) + (fbm(x * 5 + 40, z * 5 + 40, 999, 3) - .5) * .16); } h2.computeVertexNormals(); }
    const m2 = new THREE.Mesh(h2, M.hot); m2.position.set(5.35, 1.02, 0); for (const m of [m1, m2]) { m.castShadow = m.receiveShadow = true; G.add(m); } G.gosenice = tr; return G;
  }

  /* ── tandem valjar ── */
  function roller() {
    const p = new Part(), R = .62;
    p.ext(M.yel, [[-.62, .78], [.5, .78], [.5, 1.2], [.62, 1.62], [-.62, 1.62]], 1.25, 0, .07).ext(M.yel, [[.35, .85], [1.75, 1.36], [1.75, 1.5], [1.45, 1.72], [.35, 1.72]], 1.3, 0, .09).ext(M.yel, [[-.35, .85], [-1.75, 1.36], [-1.75, 1.5], [-1.45, 1.66], [-.35, 1.66]], 1.3, 0, .09);
    for (const s of [-1, 1]) for (const z of [-.87, .87]) p.ext(M.dark, [[s * 1.25 - .14, .5], [s * 1.25 + .14, .5], [s * 1.25 + .2, 1.42], [s * 1.25 - .2, 1.42]], .08, z, .02).box(M.dark, .5, .1, .3, s * 1.25, 1.42, z * .85, .02);
    for (let i = 0; i < 7; i++) for (const z of [-.655, .655]) p.box(M.dark, .06, .26, .015, .75 + i * .11, 1.46, z, 0);
    p.box(M.dark, .5, .14, .55, -.25, 1.92, 0, .05).box(M.dark, .14, .6, .55, -.52, 2.2, 0, .05).box(M.dark, .2, .5, .7, .45, 1.95, 0, .04, [0, 0, .2]).add(new THREE.TorusGeometry(.19, .02, 8, 24), M.dark, [.24, 2.25, 0], [0, PI / 2 - .5, 0]).bar(M.dark, [.4, 2.1, 0], [.24, 2.25, 0], .02);
    for (const x of [-.75, .75]) for (const z of [-.6, .6]) p.bar(M.dark, [x, 1.6, z], [x * .92, 3, z], .04); p.box(M.yel, 1.95, .09, 1.5, 0, 3.05, 0, .04).cyl(M.amber, .08, .15, 'y', -.7, 3.17, .5, 12);
    for (const s of [-1, 1]) for (const z of [-.5, .5]) p.box(M.lamp, .05, .12, .18, s * 1.76, 1.44, z, .02); p.cyl(M.dark, .05, .4, 'y', 1.1, 1.9, -.4, 10);
    const d = new Part().cyl(M.drum, R, 1.68, 'z', 0, 0, 0, 56); for (const z of [-.845, .845]) d.cyl(M.dark, R * .86, .02, 'z', 0, 0, z, 40).cyl(M.steel, .16, .08, 'z', 0, 0, z, 18); for (let i = 0; i < 5; i++) { const a = i / 5 * PI * 2; for (const z of [-.86, .86]) d.cyl(M.worn, .07, .03, 'z', cos(a) * .36, sin(a) * .36, z, 12); }
    const D = [-1.25, 1.25].map(x => { const m = d.build(); m.position.set(x, R, 0); return m; }), g = grp(p.build(), ...D); g.add(decal(1.15, 0, 1.2, .642, 0, true), decal(1.15, 0, 1.2, -.642, PI, true)); g.valja = x => D.forEach(m => m.rotation.z = -x / R);
    const w = worker({ sit: 1, hat: M.hatY }); w.position.set(-.28, 1.08, 0); g.add(w); return g;
  }

  /* ── delavci ── */
  function worker({ hat = M.hatY, sit = 0, tool = null, vest = M.vest } = {}) {
    const cap = (p, m, r, l, x, y, z, rot) => p.add(new THREE.CapsuleGeometry(r, l, 5, 12), m, [x, y, z], rot);
    const t = new Part(); t.add(new THREE.CapsuleGeometry(.175, .3, 6, 16).scale(.78, 1, 1.12), vest, [0, 1.2, 0]).add(new THREE.CapsuleGeometry(.15, .1, 5, 14).scale(.85, 1, 1.1), M.jean, [0, .93, 0]);
    t.add(new THREE.CylinderGeometry(.177, .177, .05, 20, 1, true).scale(.8, 1, 1.135), M.refl, [0, 1.12, 0]).add(new THREE.CylinderGeometry(.18, .18, .05, 20, 1, true).scale(.8, 1, 1.135), M.refl, [0, 1.25, 0]);
    t.cyl(M.skin, .055, .12, 'y', 0, 1.5, 0, 12).add(new THREE.SphereGeometry(.105, 18, 14).scale(1, 1.18, .88), M.skin, [.01, 1.63, 0]).add(new THREE.SphereGeometry(.135, 20, 10, 0, PI * 2, 0, PI / 2).scale(1.08, .95, .95), hat, [0, 1.67, 0]).cyl(hat, .15, .02, 'y', .03, 1.675, 0, 20).add(new THREE.SphereGeometry(.03, 8, 8), M.skin, [.115, 1.62, 0]);
    const g = grp(t.build()), limb = (m1, m2, r, l1, l2, end, foot) => { const a = new Part(); cap(a, m1, r, l1 - r, 0, -l1 / 2, 0); const b = new Part(); cap(b, m2, r * .82, l2 - r, 0, -l2 / 2, 0); if (foot) b.add(new THREE.CapsuleGeometry(.055, .15, 4, 10), end, [.05, -l2 - .02, 0], [0, 0, PI / 2]); else b.add(new THREE.SphereGeometry(.05, 10, 8), end, [0, -l2 - .03, 0]); const A = grp(a.build()), B = grp(b.build()); B.position.y = -l1; A.add(B); A.k = B; return A; };
    const legs = [-1, 1].map(s => { const l = limb(M.jean, M.jean, .082, .42, .4, M.boot, 1); l.position.set(0, .88, s * .095); g.add(l); return l; }), arms = [-1, 1].map(s => { const l = limb(vest, M.shirt, .058, .28, .26, M.skin); l.position.set(0, 1.4, s * .235); g.add(l); return l; });
    g.noge = (a, b, c, d) => { legs[0].rotation.z = a; legs[0].k.rotation.z = -b; legs[1].rotation.z = c; legs[1].k.rotation.z = -d; };
    g.roke = (a, b, c, d) => { arms[0].rotation.z = a; arms[0].k.rotation.z = b; arms[1].rotation.z = c; arms[1].k.rotation.z = d; };
    g.hodi = (f, v = 1, hands = 1) => { const s = sin(f), c = sin(f + PI); g.noge(s * .5 * v, max(0, -cos(f)) * .8 * v + .05, c * .5 * v, max(0, -cos(f + PI)) * .8 * v + .05); if (hands) g.roke(-s * .45 * v, .3, -c * .45 * v, .3); g.children[0].position.y = abs(cos(f)) * .03 * v; };
    if (sit) { g.noge(1.45, 1.4, 1.45, 1.4); g.roke(.9, .55, .9, .55); } else g.roke(.05, .15, .05, .15);
    if (tool) { g.add(tool); g.orodje = tool; } return g;
  }

  /* ── kontejnerji ── */
  const corr = (w, h) => { const pr = [], n = max(2, floor(w / .28)), s = w / n; for (let i = 0; i < n; i++) { const x = -w / 2 + i * s; pr.push([x, 0], [x + s * .3, 0], [x + s * .42, -.035], [x + s * .88, -.035]); } pr.push([w / 2, 0]); const v = [], uv = [], id = []; pr.forEach(([x, z]) => { v.push(x, -h / 2, z, x, h / 2, z); uv.push(0, 0, 0, 1); }); for (let i = 0; i < pr.length - 1; i++) { const a = i * 2; id.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(id); g = g.toNonIndexed(); g.computeVertexNormals(); return g; };
  function container(mat, office, frame = mat) {
    const L = 6.06, W = 2.44, H = 2.6, p = new Part();
    p.add(corr(L - .2, H - .3), mat, [0, H / 2, W / 2 - .03]).add(corr(L - .2, H - .3), mat, [0, H / 2, -W / 2 + .03], [0, PI, 0]).add(corr(W - .2, H - .3), mat, [L / 2 - .03, H / 2, 0], [0, PI / 2, 0]).add(corr(W - .2, H - .3), mat, [-L / 2 + .03, H / 2, 0], [0, -PI / 2, 0]).box(frame, L - .06, .05, W - .06, 0, H - .06, 0, .01).box(M.dark, L - .1, .1, W - .1, 0, .12, 0, 0);
    for (const x of [-1, 1]) for (const z of [-1, 1]) { p.box(frame, .14, H - .1, .14, x * (L / 2 - .07), H / 2, z * (W / 2 - .07), .02); for (const y of [.06, H - .06]) p.box(frame, .19, .13, .17, x * (L / 2 - .08), y, z * (W / 2 - .07), .015); }
    for (const z of [-1, 1]) for (const y of [.09, H - .08]) p.box(frame, L - .2, .15, .1, 0, y, z * (W / 2 - .05), .015); for (const x of [-1, 1]) for (const y of [.09, H - .08]) p.box(frame, .1, .15, W - .2, x * (L / 2 - .05), y, 0, .015);
    if (office) { const z = W / 2; p.box(M.white, .98, 2.1, .06, -2.25, 1.2, z, .015).box(M.dark, .86, 1.98, .05, -2.25, 1.2, z + .012, .01).box(M.white, .8, 1.92, .05, -2.25, 1.2, z + .02, .01).box(M.glass, .5, .55, .02, -2.25, 1.75, z + .045, 0).box(M.steel, .13, .03, .06, -1.95, 1.15, z + .07, .01); for (const x of office) p.box(M.white, 1.16, 1.06, .08, x, 1.55, z, .02).box(M.glass, .98, .88, .03, x, 1.55, z + .035, 0).box(M.white, .05, .9, .05, x, 1.55, z + .04, .01).box(M.steel, 1.2, .04, .14, x, 1, z + .05, .01); p.box(M.white, .8, .6, .35, 2.4, 2.0, -W / 2 - .18, .04).box(M.steel, 1, .06, .55, -2.25, .14, z + .3, .01); }
    else { for (const s of [-1, 1]) for (const k of [.28, .82]) p.bar(M.steel, [L / 2 + .04, .15, s * k], [L / 2 + .04, H - .15, s * k], .022).box(M.steel, .05, .05, .3, L / 2 + .06, 1.1, s * (k - .1), .01); }
    return p.build();
  }

  /* ───────────── postavitev gradbišča ───────────── */
  const at = (o, x, y, z, r = 0) => { o.position.set(x, y, z); o.rotation.y = r; scene.add(o); return o; };
  const plate = (w, h, x, y, z, m = M.white) => { const b = new Part().box(m, w, h, .05, 0, 0, 0, .015).build(); b.add(decal(min(w * .93, h * .9 * LA), 0, 0, .03)); b.position.set(x, y, z); return b; };
  { const zc = -14.5;
    const a = at(container(M.white, [.2, 2.05], M.navy), -18.5, .02, zc), b = at(container(M.navy, null), -11.9, .02, zc), c = at(container(M.navy, null), -18.5, 2.64, zc), e = at(container(M.yel, null, M.navy), -25.4, .02, zc - .4, .12);
    b.add(decal(5.3, 0, 1.32, 1.235)); c.add(decal(5.5, 0, 1.32, 1.235)); e.add(decal(5.2, 0, 1.32, 1.235)); a.add(decal(1.1, -1.1, .55, 1.235, 0, true));
    b.add(decal(2.2, 3.12, 1.6, 0, PI / 2));
    at(new Part().box(M.blue, 1.1, 2.1, 1.1, 0, 1.1, 0, .06).box(M.white, 1.18, .18, 1.18, 0, 2.22, 0, .08).box(M.white, .74, 1.8, .03, 0, 1.08, .55, .02).box(M.dark, .1, .06, .04, .26, 1.1, .58, .01).build(), -6.6, 0, -15.2, .1);
  }
  await pauza();
  { // gradbena ograja s transparenti
    const p = new Part(); p.bar(M.steel, [-1.7, .15, 0], [-1.7, 2, 0], .02).bar(M.steel, [1.7, .15, 0], [1.7, 2, 0], .02).bar(M.steel, [-1.7, 1.98, 0], [1.7, 1.98, 0], .02).bar(M.steel, [-1.7, .2, 0], [1.7, .2, 0], .02).box(M.conc, .7, .14, .24, -1.75, .08, 0, .03);
    for (let i = 1; i < 34; i++) p.bar(M.steel, [-1.7 + i * .1, .2, 0], [-1.7 + i * .1, 1.98, 0], .0035, 3); for (let i = 1; i < 9; i++) p.bar(M.steel, [-1.7, .2 + i * .2, 0], [1.7, .2 + i * .2, 0], .0035, 3);
    const l = []; for (let i = 0; i < 25; i++) l.push([-42 + i * 3.5, 0, -22.6 + sin(i * .7) * .12, sin(i * 1.7) * .03]); for (let i = 0; i < 6; i++) l.push([-3.4 + i * 3.5, 0, -12.6, 0]); scene.add(inst(l, p));
    for (const x of [-3.4, 3.6, 10.6]) scene.add(plate(3.3, 1.2, x, 1.2, -12.53, M.navy));
  }
  { // betonske cevi, robniki na paletah, jaški
    const p = new Part(), pr = [[.42, -1.2], [.52, -1.2], [.52, 1.2], [.42, 1.2], [.42, -1.2]].map(a => new THREE.Vector2(...a)), cg = new THREE.LatheGeometry(pr, 28);
    for (const [y, xs] of [[.52, [0, 1.06, 2.12, 3.18]], [1.44, [.53, 1.59, 2.65]], [2.36, [1.06, 2.12]]]) for (const x of xs) p.add(cg, M.conc, [x, y, 0], [PI / 2, 0, 0]); at(p.build(), 5.2, 0, -16.6, .06);
    const k = new Part(); for (const [px, pz] of [[0, 0], [1.6, .2], [.2, 1.5]]) { for (let i = 0; i < 3; i++) k.box(M.wood, 1.1, .03, .12, px, .13, pz - .36 + i * .36, 0).box(M.wood, .1, .1, .9, px - .45 + i * .45, .06, pz, 0); for (let y = 0; y < 3; y++) for (let i = 0; i < 5; i++) k.box(M.conc, 1, .24, .15, px + rnd(-.01, .01), .27 + y * .25, pz - .34 + i * .17, .015); } at(k.build(), -1.8, 0, -10.6, .1);
    const o = new Part(); for (let i = 0; i < 6; i++) for (let j = 0; j < 6 - i; j++) o.cyl(M.orange, .11, 5, 'x', 0, .12 + i * .19, -.6 + j * .22 + i * .11, 14); at(o.build(), 13.8, 0, -11, .03);
  }
  const pile = (x, z, r, h, mat, s, k) => { const n = 56, g = new THREE.PlaneGeometry(r * 2.4, r * 2.4, n, n); g.rotateX(-PI / 2); const p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < p.count; i++) { const a = p.getX(i), b = p.getZ(i), d = hypot(a, b) / r * (1 + .28 * (fbm(a / r * 1.4 + 50, b / r * 1.4 + 50, 999, s) - .5)); p.setY(i, h * max(-.05, 1 - d) * (1 - .25 * Math.exp(-d * d * 14)) + (fbm(a * 2 + 90, b * 2 + 90, 9999, s, 3) - .5) * .22 * ss(1.08, .7, d) - .06); uv.setXY(i, a * k, b * k); } g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; m.position.set(x, 0, z); scene.add(m); };
  pile(15.6, -18.6, 3, 2, M.stone, 3, .3); pile(37.5, -15.5, 4.4, 3, M.soil, 6, .2); pile(39, -21, 3.4, 2.4, M.soil, 8, .2); pile(9.8, -20.2, 2.4, 1.5, M.soil, 12, .3);

  { // zaščite: plastične ograde, stožci, table, letve z lučmi
    const jr = (m) => new Part().ext(m, [[-.28, 0], [.28, 0], [.28, .18], [.12, .42], [.08, .85], [-.08, .85], [-.12, .42], [-.28, .18]], 1.46, 0, .025).box(M.dark, .1, .09, .5, .2, .1, .0, .01), A = [], B = []; for (let i = 0; i < 22; i++) (i % 2 ? A : B).push([3.4 + i * 1.5, .0, 4.95, PI / 2]);
    const mw = grime(std(0xeeeeea, .5), .8), mr = grime(std(0xd01f14, .5), .8); scene.add(inst(A, jr(mr)), inst(B, jr(mw)));
    const cone = new Part().add(new THREE.CylinderGeometry(.035, .15, .68, 22), M.orange, [0, .38, 0]).box(M.dark, .4, .05, .4, 0, .03, 0, .015).add(new THREE.CylinderGeometry(.093, .117, .13, 22), M.refl, [0, .34, 0]).add(new THREE.CylinderGeometry(.06, .083, .12, 22), M.refl, [0, .52, 0]), cl = []; for (let i = 0; i < 17; i++) cl.push([1.5 - i * 2.4, .0, 4.75 + rnd(-.06, .06), rnd(0, 3)]); for (let i = 0; i < 11; i++) cl.push([-16 + i * 3.1, 0, -5 + rnd(-.1, .1), rnd(0, 3)]); scene.add(inst(cl, cone));
    const stripe = canvasTex(256, 64, (c, w, h) => { c.fillStyle = '#f2f2ee'; c.fillRect(0, 0, w, h); c.fillStyle = '#c8170d'; for (let i = -1; i < 5; i++) { c.beginPath(); c.moveTo(i * 64, h); c.lineTo(i * 64 + 32, h); c.lineTo(i * 64 + 80, 0); c.lineTo(i * 64 + 48, 0); c.fill(); } }), sM = std(0xffffff, .45, 0, { map: stripe });
    const b = new Part(); for (const y of [.95, .55]) b.add(new THREE.BoxGeometry(2, .24, .04), sM, [0, y, 0]); for (const x of [-.85, .85]) b.bar(M.steel, [x, .05, 0], [x, 1.15, 0], .025).box(M.dark, .24, .1, .7, x, .06, 0, .02).cyl(M.amber, .1, .06, 'z', x, 1.28, 0, 20).box(M.dark, .12, .1, .1, x, 1.16, 0, .02);
    scene.add(inst([[43, 0, -1.6, PI / 2], [43, 0, 1.6, PI / 2], [2.2, 0, -6.3, .1], [25.5, 0, -12.7, 0], [28.4, 0, -12.7, .04], [31.3, 0, -12.8, -.05]], b));
    const tab = (w, h, f) => { const t = canvasTex(256, 256, f), g = new Part().bar(M.steel, [0, 0, 0], [0, 2.5, 0], .03, 12).box(M.dark, .6, .09, .6, 0, .05, 0, .02).build(), m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), std(0xffffff, .4, 0, { map: t, alphaTest: .5, side: THREE.DoubleSide })); m.position.set(0, 2.05, .045); m.castShadow = true; g.add(m); return g; };
    const tri = (c, fn) => { c.lineJoin = 'round'; c.beginPath(); c.moveTo(128, 26); c.lineTo(238, 220); c.lineTo(18, 220); c.closePath(); c.fillStyle = '#ffd400'; c.fill(); c.lineWidth = 26; c.strokeStyle = '#c8170d'; c.stroke(); fn(c); };
    const kop = c => { c.fillStyle = c.strokeStyle = '#111'; c.lineCap = 'round'; c.lineWidth = 11; c.beginPath(); c.arc(121, 98, 10, 0, 7); c.fill(); c.beginPath(); c.moveTo(116, 116); c.lineTo(104, 152); c.lineTo(88, 196); c.moveTo(104, 152); c.lineTo(126, 172); c.lineTo(122, 197); c.stroke(); c.lineWidth = 7; c.beginPath(); c.moveTo(116, 118); c.lineTo(136, 142); c.lineTo(150, 150); c.moveTo(118, 130); c.lineTo(164, 184); c.stroke(); c.beginPath(); c.moveTo(150, 199); c.quadraticCurveTo(176, 158, 202, 199); c.fill(); };
    const disc = c => { c.beginPath(); c.arc(128, 128, 112, 0, 7); c.fillStyle = '#fff'; c.fill(); c.lineWidth = 26; c.strokeStyle = '#c8170d'; c.stroke(); c.fillStyle = '#111'; c.font = '900 116px Arial'; c.textAlign = 'center'; c.fillText('30', 128, 170); };
    at(tab(1, 1, c => tri(c, kop)), -7.5, 0, 5.7, -.25); at(tab(.75, .75, disc), -9.2, 0, 5.75, -.25); at(tab(1, 1, c => tri(c, kop)), 12, 0, -5.6, .1);
  }
  await pauza();

  /* drevje: kartice z listjem, normale navzven */
  const foliage = [];
  {
    const leaf = canvasTex(256, 256, (c, w) => { for (let i = 0; i < 900; i++) { const a = rnd(0, 6.28), r = Math.sqrt(rnd()) * w * .46, l = rnd(19, 43) | 0, s = rnd(4, 8); c.save(); c.translate(w / 2 + cos(a) * r, w / 2 + sin(a) * r); c.rotate(rnd(0, 6.28)); c.fillStyle = `hsl(${rnd(76, 104) | 0} ${rnd(27, 42) | 0}% ${l}%)`; c.beginPath(); c.ellipse(0, 0, s, s * .5, 0, 0, 7); c.fill(); c.restore(); } }, 4);
    const fir = canvasTex(256, 256, (c, w) => { c.lineCap = 'round'; const tw = (x, y, a, l, d) => { const x2 = x + cos(a) * l, y2 = y + sin(a) * l; c.strokeStyle = '#3b3220'; c.lineWidth = d ? 2 : 4; c.beginPath(); c.moveTo(x, y); c.lineTo(x2, y2); c.stroke(); for (let i = 0; i < l / 1.6; i++) { const k = i / (l / 1.6), px = lerp(x, x2, k), py = lerp(y, y2, k); for (const s of [-1, 1]) { const b = a + s * rnd(.5, .95), m = rnd(9, 15) * (1.15 - k * .6); c.strokeStyle = `hsl(${rnd(100, 135) | 0} ${rnd(22, 36) | 0}% ${rnd(17, 33) | 0}%)`; c.lineWidth = 2.2; c.beginPath(); c.moveTo(px, py); c.lineTo(px + cos(b) * m, py + sin(b) * m); c.stroke(); } } if (!d) for (let i = 1; i < 8; i++) for (const s of [-1, 1]) tw(lerp(x, x2, i / 8.5), lerp(y, y2, i / 8.5), a + s * .75, (1 - i / 9) * 88 + 16, 1); }; tw(6, w / 2, 0, 232, 0); }, 4);
    const card = (P, N, U, o, u, v, n) => { const c = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]; for (const [a, b] of c) { P.push(o.x + u.x * a + v.x * b, o.y + u.y * a + v.y * b, o.z + u.z * a + v.z * b); N.push(n.x, n.y, n.z); U.push(a / 2 + .5, b / 2 + .5); } };
    const geo = (P, N, U) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); const C = []; let hi = 0; for (let i = 1; i < P.length; i += 3) hi = max(hi, P[i]); for (let i = 0; i < P.length; i += 3) { const k = clamp(.38 + .75 * P[i + 1] / hi + .12 * N[i * 1 + 2]); C.push(k, k, k); } g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); return g; };
    const broad = () => { const P = [], N = [], U = []; const bl = []; for (let i = 0; i < 9; i++) { const a = rnd(0, 6.28), r = rnd(.3, 1.9); bl.push([V(cos(a) * r, rnd(3.2, 6.6), sin(a) * r), rnd(1.1, 1.8)]); } for (const [c, R] of bl) for (let i = 0; i < 26; i++) { const n = V(rnd(-1, 1), rnd(-.7, 1), rnd(-1, 1)).normalize(), o = c.clone().addScaledVector(n, R * rnd(.6, 1)), u = V(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).cross(n).normalize(), v = n.clone().cross(u).addScaledVector(n, rnd(-.6, .6)).normalize(), s = rnd(.4, .72), nn = o.clone().sub(V(0, 4.4, 0)).normalize().lerp(n, .4).add(V(0, .25, 0)).normalize(); card(P, N, U, o, u.multiplyScalar(s), v.multiplyScalar(s), nn); } return geo(P, N, U); };
    const spruce = () => { const P = [], N = [], U = [], H = 11; for (let y = 1.1; y < H - .3; y += .42) { const R = (1 - y / H) * 2.7 + .25, n = max(5, floor(R * 4)), a0 = rnd(0, 6); for (let i = 0; i < n; i++) { const a = a0 + i / n * 6.283 + rnd(-.2, .2), d = V(cos(a), -.32 - rnd(0, .2), sin(a)).normalize(), t = V(-sin(a), 0, cos(a)), l = R * rnd(.85, 1.12) / 2; card(P, N, U, V(0, y, 0).addScaledVector(d, l), d.clone().multiplyScalar(l), t.multiplyScalar(l * .85 + .1), V(cos(a) * .8, .75, sin(a) * .8).normalize()); } } card(P, N, U, V(0, H - .2, 0), V(0, .6, 0), V(.2, 0, .2), V(0, 1, 0)); return geo(P, N, U); };
    const trunk = std(0x4a3b2c, 1), mk = map => new THREE.MeshLambertMaterial({ map, alphaTest: .42, side: THREE.DoubleSide, vertexColors: true }), mL = mk(leaf), mF = mk(fir);
    for (const m of [mL, mF]) m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize(vNormal);').replace('#include <opaque_fragment>', 'outgoingLight+=diffuseColor.rgb*vec3(.26,.28,.16);\n#include <opaque_fragment>'); };
    const lists = [[], [], [], []], N = [220, 620, 900][q] || 220; let tries = 0;
    while (lists.flat().length < N && tries++ < 20000) { const x = rnd(-150, 150), d = rnd() ** 1.7, z = -28 - d * 150; if (nz(x, z, 30) < .44 && z > -70) continue; const f = nz(x + 300, z, 40) + d * .22 > .53; lists[(f ? 2 : 0) + (rnd() > .5 ? 1 : 0)].push([x, height(x, z) - .15, z, rnd(0, 6), (f ? rnd(.75, 1.45) : rnd(.8, 1.35)) * (z > -34 ? .75 : 1)]); }
    for (let i = 0; i < 14; i++) lists[i % 4].push([(i % 2 ? 1 : -1) * rnd(48, 90), 0, rnd(10, 24), rnd(0, 6), rnd(.8, 1.2)]);
    [broad(), broad(), spruce(), spruce()].flatMap((g, k) => [true, false].map(b => [g, k, lists[k].filter(p => (p[2] > -46 && abs(p[0]) < 75) === b), b])).forEach(([g, k, L, blizu]) => { if (!L.length) return; const m = new THREE.InstancedMesh(g, k < 2 ? mL : mF, L.length), tm = new THREE.InstancedMesh(new THREE.CylinderGeometry(.06, k < 2 ? .24 : .2, k < 2 ? 5 : 9, 8).translate(0, k < 2 ? 2.5 : 4.5, 0), trunk, L.length), o = new THREE.Object3D(), c = new THREE.Color(); L.forEach(([x, y, z, r, s], i) => { o.position.set(x, y, z); o.rotation.y = r; o.scale.set(s, s * rnd(.9, 1.15), s); o.updateMatrix(); m.setMatrixAt(i, o.matrix); tm.setMatrixAt(i, o.matrix); m.setColorAt(i, c.setHSL(k < 2 ? rnd(.13, .27) : .3, .22, rnd(.62, .92))); }); m.renderOrder = 1; tm.receiveShadow = false; m.frustumCulled = tm.frustumCulled = false; scene.add(m, tm); foliage.push(m); });
    // trava v ospredju in ob robovih
    const P = [], NN = [], C = []; for (let i = 0; i < 9; i++) { const a = rnd(0, 6.28), x = rnd(-.16, .16), z = rnd(-.16, .16), h = rnd(.1, .3), b = rnd(-.1, .1), w = .012; P.push(x - cos(a) * w, 0, z - sin(a) * w, x + cos(a) * w, 0, z + sin(a) * w, x + b, h, z + b * .6); for (let k = 0; k < 3; k++) NN.push(0, 1, 0); C.push(.3, .3, .3, .3, .3, .3, 1, 1, 1); }
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); gg.setAttribute('normal', new THREE.Float32BufferAttribute(NN, 3)); gg.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    const n = [4000, 12000, 30000][q], gm = new THREE.InstancedMesh(gg, (m => { m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize(vNormal);'); }; return m; })(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, vertexColors: true })), n), o = new THREE.Object3D(), c = new THREE.Color(); let k = 0; for (let i = 0; i < n * 3 && k < n; i++) { const back = rnd() < .18, x = rnd(-48, 48), z = back ? rnd(-34, -24.5) : 7 + rnd() ** 1.3 * 20; if (nz(x, z, 3) < .42 && z < 9.5 && !back) continue; o.position.set(x, height(x, z) - .02, z); o.rotation.y = rnd(0, 6); o.scale.setScalar(rnd(.7, 1.7)); o.updateMatrix(); gm.setMatrixAt(k, o.matrix); gm.setColorAt(k++, c.setHSL(rnd(.17, .26), rnd(.3, .45), rnd(.3, .5))); } gm.count = k;  gm.frustumCulled = false; scene.add(gm); foliage.push(gm);
  }
  await pauza();

  /* stroji in ljudje */
  const EX = (await pauza(), at)(excavator(), 22, 0, -17), TL = (await pauza(), at)(truck(M.white, M.navy), 17.6, 0, -23.2), TA = (await pauza(), at)(truck(M.yel, M.navy), 0, .02, 0), TV = (await pauza(), at)(truck(M.white, M.yel), 60, .02, -8.5, PI), PV = (await pauza(), at)(paver(), 0, .02, 0), RO = [at(roller(), 0, .12, -1.78), (await pauza(), at)(roller(), 0, .12, 1.78)];
  EX.rotation.y = 0; const EX2 = at(excavator(), -33, 0, -18.5, .5); EX2.pose(.4, 5.6, 1.6, -.35, 0);
  const rake = () => new Part().bar(M.wood, [.1, 1.15, -.1], [1.35, .08, .1], .017).box(M.steel, .05, .09, .75, 1.38, .06, .1, .01).build(), shovel = () => new Part().bar(M.wood, [.15, 1.2, -.12], [.85, .35, .1], .018).box(M.steel, .32, .02, .24, 1, .2, .12, .005, [0, 0, -.65]).build();
  const W = { r1: at(worker({ tool: rake() }), 0, .12, 2.6, PI), r2: at(worker({ tool: rake(), hat: M.hat }), 0, .12, -2.4, PI), sc: at(worker({ hat: M.hat }), 0, .55, 2.9, 0), op: worker({ sit: 1 }), l1: at(worker({}), 0, .12, 0), sh: at(worker({ tool: shovel() }), 0, .02, 4.15, PI * .5), bo: at(worker({ hat: M.hat, vest: M.vest }), -8.3, 0, -10.9, -.5), bo2: at(worker({}), -7.3, 0, -10.5, PI + .3), fl: at(worker({}), 34, 0, -6.4, -2.4) };
  W.op.position.set(1.95, 1.5, .75); PV.add(W.op);
  W.bo.add(new Part().box(M.white, .3, .02, .42, .36, 1.22, 0, .005, [0, 0, .5]).build()); W.bo.roke(.55, 1, .55, 1); W.bo2.roke(1.1, .5, .1, .2);
  const mark = at(new Part().box(M.yel, .75, .4, .45, .5, .55, 0, .05).cyl(M.white, .16, .45, 'y', .5, .95, 0, 18).box(M.dark, .3, .25, .3, .95, .6, 0, .04).bar(M.dark, [.2, .7, .2], [-.35, 1.08, .2], .02).bar(M.dark, [.2, .7, -.2], [-.35, 1.08, -.2], .02).bar(M.dark, [-.35, 1.08, -.26], [-.35, 1.08, .26], .02).cyl(M.rubber, .17, .07, 'z', .25, .17, .26, 18).cyl(M.rubber, .17, .07, 'z', .25, .17, -.26, 18).cyl(M.rubber, .13, .07, 'z', .98, .13, 0, 18).cyl(M.steel, .04, .3, 'y', .02, .25, 0, 10).build(), 0, .12, 0);

  /* para, prah, izpuh – brez stanja, izračunano iz časa */
  const puffs = (n, life, size, color, op, up, spread, box) => {
    const g = new THREE.BufferGeometry(), a = new Float32Array(n * 4); for (let i = 0; i < a.length; i++) a[i] = rnd(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('s', new THREE.BufferAttribute(a, 4));
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { tZ, t: { value: 0 }, o: { value: V(0, 0, 0) }, v: { value: V(0, 0, 0) }, k: { value: 1 }, px: { value: 800 }, c: { value: new THREE.Color(color) }, b: { value: V(...box) } },
      vertexShader: `attribute vec4 s;uniform float t,px;uniform vec3 o,v,b;varying float a;varying float r;void main(){float g=fract(t/${life.toFixed(2)}+s.x),A=g*${life.toFixed(2)};vec3 p=o-v*A+(s.yzw-.5)*b+vec3((s.y-.5)*${spread.toFixed(2)}+.25,${up.toFixed(2)}*(.6+s.z*.8),(s.w-.5)*${spread.toFixed(2)})*A;vec4 q=viewMatrix*vec4(p,1.);gl_Position=projectionMatrix*q;gl_PointSize=min(px*${size.toFixed(2)}*(.35+g*1.4)/-q.z,420.);a=smoothstep(0.,.12,g)*pow(1.-g,1.6);r=s.y*6.28;}`,
      fragmentShader: `uniform vec3 c;uniform float k;varying float a,r;${GN}void main(){vec2 p=gl_PointCoord-.5;float d=length(p);p=mat2(cos(r),-sin(r),sin(r),cos(r))*p;float n=gN(vec3(p*5.,r*9.))*.6+gN(vec3(p*11.,r*5.))*.4;float m=smoothstep(.5,.05,d+(n-.5)*.35);gl_FragColor=vec4(c,m*a*k*${op.toFixed(3)});\n#include <tonemapping_fragment>\n}` });
    const p = new THREE.Points(g, m); p.frustumCulled = false; p.renderOrder = 5; scene.add(p); return m.uniforms;
  };
  const steam = puffs(90, 3.2, 1.7, 0xe8e8ea, .1, .55, .5, [.5, .1, 6.6]), steam2 = puffs(30, 2.4, 1.3, 0xe8e8ea, .13, .8, .5, [1.2, .2, 1.8]), dustV = puffs(70, 3.6, 2.6, 0xb09a7c, .13, .3, .9, [2.5, .2, 2.4]), dustB = puffs(46, 2, 1.6, 0xa58d6e, .2, -.1, .9, [1, .5, 1]), exh = puffs(18, 1.4, .5, 0x3c3c3c, .16, 1.3, .3, [.05, .05, .05]);
  const clods = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(.09, 0), M.soil, 80), cs = [...Array(80)].map(() => [rnd(), rnd(-.5, .5), rnd(-.45, .45), rnd(.4, 1.6), rnd(0, 6)]); clods.castShadow = true; clods.frustumCulled = false; scene.add(clods);
  const flow = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(.07, 0), M.hot, 90), fs = [...Array(90)].map(() => [rnd(), rnd(-.9, .9), rnd(.5, 1.6), rnd(0, 6)]); flow.frustumCulled = false; scene.add(flow);

  /* ───────────── gibanje ───────────── */
  const VP = 1.0, xP = t => -21 + VP * t, OSC = PI * 2 / 13, xR = (t, i) => xP(t) - 9.2 + 5 * sin(t * OSC + (i ? 2.6 : 0));
  const rollFront = (t, i) => { let m = -99; for (let k = 0; k < 14; k++) m = max(m, xR(t - k, i)); return max(m, xR(t, i)); };
  // cikel bagra 12 s: [čas, zasuk, doseg, višina, kot žlice, polnost]
  const DIG = [[0, 0, 7.5, .75, .15, 0], [1.2, 0, 7.35, -.35, .1, 0], [3.2, 0, 5.7, -.35, -1, .8], [4, 0, 5.5, .5, -1.75, 1], [5, .15, 5.6, 3, -1.85, 1], [7, 1.5, 6.1, 4.35, -1.75, 1], [7.5, 1.56, 6.2, 4.4, -1.5, 1], [8.7, 1.56, 6.4, 4.45, .35, 0], [9.3, 1.5, 6.4, 4.4, .35, 0], [11.2, .1, 7.1, 2.4, .3, 0], [12, 0, 7.5, .75, .15, 0]];
  const key = (K, t) => { let i = 0; while (i < K.length - 2 && t > K[i + 1][0]) i++; const n = K.length - 1, p1 = K[i], p2 = K[i + 1], p0 = K[i ? i - 1 : 0], p3 = K[min(n, i + 2)], h = p2[0] - p1[0], u = clamp((t - p1[0]) / h); return p1.slice(1).map((_, j) => { j++; const s = (p2[j] - p1[j]) / h, m = (a, b, c) => { const x = b[0] - a[0] ? (b[j] - a[j]) / (b[0] - a[0]) : 0, y = c[0] - b[0] ? (c[j] - b[j]) / (c[0] - b[0]) : 0; return x * y <= 0 ? 0 : 2 * x * y / (x + y); }, m1 = m(p0, p1, p2) * h, m2 = m(p1, p2, p3) * h, a = u * u, b = a * u; return (2 * b - 3 * a + 1) * p1[j] + (b - 2 * a + u) * m1 + (-2 * b + 3 * a) * p2[j] + (b - a) * m2; }); };
  // kamera: [čas, položaj, pogled]
  const CAM = [[0, -2.5, 6.2, 19, -9.5, .9, -4.5], [7.5, 13.5, 4.8, 4.5, 21.5, 2, -16.5], [13.5, 17.5, 3.4, -3.2, 23, 2.3, -17.5], [21, 12.5, 3.1, 9.8, 3, 1.5, -.5], [27, 7.5, 2.3, 8.8, 4.2, 1.3, 0], [33, 1.5, 2.2, 8.6, 2.2, 1.35, -1.3], [39, -8, 2.5, 4.6, -15.5, 2.35, -12], [44, -23, 5.6, 10, -4, 2.2, -4], [48, -29, 8.6, 13, 3, 2.6, -4]];
  const o3 = new THREE.Object3D(), tmp = V(0, 0, 0); let mx = 0, my = 0, cx = 0, cy = 0, aspect = 1.6;
  function pose(T0) {
    const t = ((T0 % DOLZINA) + DOLZINA) % DOLZINA, x = xP(t); skyMat.uniforms.t.value = T0;
    R.uP.value = x + .1; R.uR.value.set(rollFront(t, 0), rollFront(t, 1)); R.uL.value = x - 24;
    PV.position.x = x; PV.position.y = .02 + sin(t * 31) * .003; PV.gosenice.forEach(g => g.premik(-x));
    TA.position.x = x + 6.15; TA.kolesa(x); const tip = lerp(.32, .72, ss(0, 40, t)); TA.keson(tip, lerp(.8, .32, t / 48), M.hot, .5 + tip * .4);
    RO.forEach((r, i) => { const a = xR(t, i); r.position.x = a; r.valja(a); r.position.y = .12 + sin(t * 70 + i) * .002; });
    const wh = -8.5, vx = 62 - ((t + 10) % 48) * 3.4; TV.position.set(vx, .02 + sin(t * 9) * .012, wh); TV.kolesa(-vx); TV.keson(0, .75, M.stone); TV.rotation.z = sin(t * 7.3) * .003;
    const c = t % 12, n = floor(t / 12), k = key(DIG, c); EX.pose(...k); EX.rotation.x = c > 1.5 && c < 4 ? sin(t * 23) * .003 : 0; TL.keson(0, .22 + (n + ss(7.6, 8.8, c)) * .15, M.soil);
    // ljudje
    const st = x - .12; W.sc.position.set(x - .1, .56, 2.6); W.sc.roke(.8, .6, .5 + sin(t) * .1, .7);
    const raker = (w, z, ph, d) => { const f = t * 1.0 + ph; w.position.x = x - d; w.position.z = z; w.rotation.y = 0; w.hodi(t * 3.1 + ph, .55, 0); const s = sin(f * 2.4) * .22; w.roke(.75 + s, .25, .95 + s, .15); w.orodje.position.x = s * .9; }; raker(W.r1, 2.7, 0, 2.1); raker(W.r2, -2.6, 2, 2.5);
    mark.position.x = x - 24; W.l1.position.set(x - 24.72, .12, 0); W.l1.hodi(t * 3.4, .6, 0); W.l1.roke(.85, .35, .85, .35);
    W.sh.position.set(x + 2.2, .02, -4.3); W.sh.rotation.y = 0; W.sh.hodi(t * 3.3, .6, 0); W.sh.roke(.7, .4, .85, .2);
    W.bo2.roke(1.15 + sin(t * 1.7) * .18, .5, .1, .2); W.fl.roke(.1, .2, 1.5 + sin(t * 3) * .35, .3);
    M.amber.emissiveIntensity = fract(t * 1.1) < .5 ? 1.7 : .25;
    // delci
    steam.t.value = steam2.t.value = dustV.t.value = dustB.t.value = exh.t.value = T0; steam.o.value.set(x + .3, .25, 0); steam.v.value.set(VP, 0, 0); steam2.o.value.set(x + 5.4, 1.5, 0); steam2.v.value.set(VP, 0, 0);
    dustV.o.value.set(vx + 1.5, .3, wh); dustV.v.value.set(-3.4, 0, 0); const dm = ss(7.4, 8, c) * (1 - ss(9, 10.2, c)); dustB.k.value = dm; dustB.o.value.set(22, 3, -23.2); exh.o.value.set(22 - 1.55 * cos(k[0]) + .5 * sin(k[0]), 2.95, -17 + 1.55 * sin(k[0]) + .5 * cos(k[0]));
    EX.updateMatrixWorld(true); const tp = EX.tip(); clods.visible = c > 7.4 && c < 9.4; if (clods.visible) cs.forEach(([a, dx, dz, s, r], i) => { const b = c - 7.55 - a * 1.05, y = tp.y + .2 - 4.9 * b * b; o3.position.set(tp.x + dx, y, tp.z + dz - .1); o3.rotation.set(r + b * 5, r, b * 3); o3.scale.setScalar(b > 0 && y > 1.9 ? s * 1.3 : .0001); o3.updateMatrix(); clods.setMatrixAt(i, o3.matrix); }); clods.instanceMatrix.needsUpdate = true;
    fs.forEach(([a, z, s, r], i) => { const b = fract(t * 1.3 + a) * .42; o3.position.set(x + 6.2 - b * 1.6, 1.62 - 4.9 * b * b * .8 , z); o3.rotation.set(r + b * 9, r, 0); o3.scale.setScalar(s); o3.updateMatrix(); flow.setMatrixAt(i, o3.matrix); }); flow.instanceMatrix.needsUpdate = true;
    // kamera
    const [px, py, pz, lx, ly, lz] = key(CAM, t), nar = clamp(1.5 / aspect, 1, 2.1); cx += (mx - cx) * .04; cy += (my - cy) * .04;
    tmp.set(lx, ly, lz); cam.position.set(px, py, pz).sub(tmp).multiplyScalar(1 + (nar - 1) * .45).add(tmp); cam.position.x += cx * 1.1; cam.position.y = max(1.3, cam.position.y + cy * .5); cam.lookAt(tmp);
    const sx = Math.round((lx * .75 + px * .25) * 2) / 2, sz = Math.round((lz * .8) * 2) / 2 - 3; sun.target.position.set(sx, 0, sz); sun.position.set(sx, 0, sz).addScaledVector(SUN, 85);
    fade.style.opacity = max(1 - ss(0, .9, t), ss(47.1, 48, t));
  }
  const fade = document.createElement('div'); fade.style.cssText = 'position:absolute;inset:0;background:#0b0b0b;pointer-events:none';

  /* izris */
  let comp, gtao;
  function pipeline() {
    comp?.dispose(); comp = null; if (q < 2) return;
    const s = renderer.getDrawingBufferSize(new THREE.Vector2()); comp = new EffectComposer(renderer, new THREE.WebGLRenderTarget(s.x, s.y, { type: THREE.HalfFloatType, samples: 4 }));
    comp.addPass(new RenderPass(scene, cam)); gtao = new GTAOPass(scene, cam, s.x, s.y); gtao.blendIntensity = .85; gtao.updateGtaoMaterial({ radius: .7, distanceExponent: 1.4, thickness: 1.2, scale: 1.1, samples: 12 }); const r = gtao.render.bind(gtao); gtao.render = (...a) => { foliage.forEach(f => f.visible = false); lMat.visible = false; r(...a); foliage.forEach(f => f.visible = true); lMat.visible = true; };
    comp.addPass(gtao); comp.addPass(new UnrealBloomPass(s.clone().multiplyScalar(.5), .16, .5, .95)); comp.addPass(new OutputPass());
  }
  function size() { const w = el.clientWidth || 1, h = el.clientHeight || 1; aspect = w / h; cam.aspect = aspect; cam.fov = aspect < 1 ? 50 : aspect < 1.4 ? 44 : 38; { const d = typeof dvig === 'function' ? dvig(w, h) : dvig; d ? cam.setViewOffset(w, h, 0, h * d, w, h) : cam.clearViewOffset(); } cam.updateProjectionMatrix(); renderer.setPixelRatio(q > 1 ? min(devicePixelRatio, 1.5) : min(min(devicePixelRatio, 1.4), Math.sqrt(1.9e6 / (w * h))) * min(1, rez / 1.25)); renderer.setSize(w, h, false); const p = h * renderer.getPixelRatio(); [steam, steam2, dustV, dustB, exh].forEach(u => u.px.value = p * .9); pipeline(); if (!run) draw(); }
  const draw = () => { pose(time); comp ? comp.render() : renderer.render(scene, cam); };
  let time = zacetek, run = false, last = 0, raf = 0, slow = 0, cnt = 0, vis = true, user = !still;
  // enakomeren ritem: 60 sličic/s (na 120 Hz zaslonu vsaka druga osvežitev). Če naprava ne zmore, zniža ločljivost, nazadnje preklopi na mirnih 30.
  let takt = 1 / 60, korak = 1, tik = 0, zgresil = 0;
  const cilj = f => { korak = max(1, Math.round(1 / takt / f)); };
  const loop = n => { raf = requestAnimationFrame(loop); if (++tik % korak) return;
    const dt = (n - last) / 1000, e = korak * takt; last = n; time += min(.1, max(1, Math.round(dt / e)) * e); draw();
    if (kakovost !== 'auto' || dt > .4 || ++cnt < 10) return; if (dt > e * 1.4) zgresil++;
    if (cnt === 55) { if (zgresil > 5) { if (rez > .85) { rez = max(.85, rez * .82); size(); } else if (1 / e > 45) cilj(30); else if (rez > .6) { rez = .6; size(); } } cnt = zgresil = 0; } };
  const upd = () => { const w = user && vis && !document.hidden; if (w === run) return; run = w; if (w) { last = performance.now(); cnt = zgresil = tik = 0; raf = requestAnimationFrame(loop); } else cancelAnimationFrame(raf); };
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  if (still) time = 30;
  { // hitrost osveževanja zaslona
    const d = []; let a = await new Promise(requestAnimationFrame); for (let i = 0; i < 14; i++) { const b = await new Promise(requestAnimationFrame); d.push(b - a); a = b; } d.sort((a, b) => a - b); takt = 1 / Math.round(1000 / clamp(d[5], 6.9, 17)); cilj(60);
  }
  cv.style.visibility = fade.style.visibility = 'hidden'; el.append(cv, fade); pose(time); await renderer.compileAsync(scene, cam);
  { const v = []; scene.traverse(o => { if (o.isMesh || o.isPoints) { v.push([o, o.frustumCulled, o.visible]); o.frustumCulled = false; o.visible = true; } }); renderer.setSize(64, 32, false); renderer.render(scene, cam); for (const [o, f, vi] of v) { o.frustumCulled = f; o.visible = vi; } await pauza(); }
  size(); cv.style.visibility = fade.style.visibility = ''; const ro = new ResizeObserver(size); ro.observe(el);
  const io = new IntersectionObserver(e => { vis = e[0].isIntersecting; upd(); }); io.observe(el); document.addEventListener('visibilitychange', upd);
  if (!touch) el.addEventListener('pointermove', e => { const r = el.getBoundingClientRect(); mx = (e.clientX - r.left) / r.width * 2 - 1; my = -((e.clientY - r.top) / r.height * 2 - 1); });
  upd(); el.classList.add('je-pripravljeno');
  return { get tece() { return user; }, predvajaj(v = !user) { user = v; upd(); return user; }, naCas(s) { time = s; draw(); }, get cas() { return time % DOLZINA; }, info: () => renderer.info.render, canvas: cv, cam, scene, renderer, unici() { user = false; upd(); ro.disconnect(); io.disconnect(); renderer.dispose(); cv.remove(); fade.remove(); } };
}
