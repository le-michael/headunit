import * as THREE from 'three';
import {
  clampUnit,
  sampleBandPeak,
  sampleEnergyProfile,
  sampleWaveformOffset,
  type EnergyProfile,
} from './audioBands';
import type {
  ThreeVisualizerPlugin,
  ThreeVisualizerScene,
  VisualizerFrame,
} from './types';

const DEFAULT_WIDTH = 960;
const DEFAULT_HEIGHT = 360;
const AUDIO_BAND_COUNT = 32;
const AUDIO_VEC_COUNT = 8;

const VERTEX_SHADER = `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision highp float;

varying vec2 vUv;

uniform float uTime;
uniform vec2 uResolution;
uniform float uBass;
uniform float uMid;
uniform float uTreble;
uniform float uOverall;
uniform float uPlaying;
uniform float uReducedMotion;
uniform vec4 uSpectrum[8];
uniform vec4 uWave[8];

const int MAX_STEPS = 56;
const float HIT_EPS = 0.0018;
const float STEP_SCALE = 0.70;
// Encloses the peak audio-expanded SDF on all axes while keeping the camera at z = 3.65 outside.
const vec3 BOUND_RADII = vec3(2.45, 1.65, 1.75);

vec4 gOrb0;
vec4 gOrb1;
vec4 gOrb2;
vec4 gOrb3;
vec4 gOrb4;
vec4 gOrb5;
vec3 gCoreScale;
float gCoreMinAxis;
float gTorusMajor;
float gTorusMinor;
float gFilamentRadius;
mat2 gCoreRotXZ;
mat2 gCoreRotXY;
mat2 gTorusRotXY;
mat2 gTorusRotYZ;
mat2 gFilamentRotXY;

// GLSL ES 1.00 / ANGLE forbids non-constant uniform array indexing, so unpack via constant-index ladders.
vec4 getSpectrumVec(int idx) {
  if (idx == 0) return uSpectrum[0];
  if (idx == 1) return uSpectrum[1];
  if (idx == 2) return uSpectrum[2];
  if (idx == 3) return uSpectrum[3];
  if (idx == 4) return uSpectrum[4];
  if (idx == 5) return uSpectrum[5];
  if (idx == 6) return uSpectrum[6];
  return uSpectrum[7];
}

vec4 getWaveVec(int idx) {
  if (idx == 0) return uWave[0];
  if (idx == 1) return uWave[1];
  if (idx == 2) return uWave[2];
  if (idx == 3) return uWave[3];
  if (idx == 4) return uWave[4];
  if (idx == 5) return uWave[5];
  if (idx == 6) return uWave[6];
  return uWave[7];
}

float pickChannel(vec4 v, int ch) {
  if (ch == 0) return v.x;
  if (ch == 1) return v.y;
  if (ch == 2) return v.z;
  return v.w;
}

// Avoid integer % (unsupported in GLSL ES 1.00) by deriving channel offsets via b - (b / 4) * 4.
float sampleSpectrumAt(float x) {
  float scaled = clamp(x, 0.0, 1.0) * 31.0;
  float f0 = floor(scaled);
  float f1 = min(f0 + 1.0, 31.0);
  float frac = scaled - f0;
  int b0 = int(f0);
  int b1 = int(f1);
  int v0 = b0 / 4;
  int c0 = b0 - v0 * 4;
  int v1 = b1 / 4;
  int c1 = b1 - v1 * 4;
  float s0 = pickChannel(getSpectrumVec(v0), c0);
  float s1 = pickChannel(getSpectrumVec(v1), c1);
  return mix(s0, s1, frac);
}

float sampleWaveAt(float x) {
  float scaled = clamp(x, 0.0, 1.0) * 31.0;
  float f0 = floor(scaled);
  float f1 = min(f0 + 1.0, 31.0);
  float frac = scaled - f0;
  int b0 = int(f0);
  int b1 = int(f1);
  int v0 = b0 / 4;
  int c0 = b0 - v0 * 4;
  int v1 = b1 / 4;
  int c1 = b1 - v1 * 4;
  float w0 = pickChannel(getWaveVec(v0), c0);
  float w1 = pickChannel(getWaveVec(v1), c1);
  return mix(w0, w1, frac);
}

mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / max(k, 0.0001);
  return min(a, b) - h * h * h * k * (1.0 / 6.0);
}

float gyroid(vec3 p) {
  return dot(sin(p), cos(p.yzx));
}

float ferrofluidField(vec3 p, float t) {
  vec3 q1 = p * 2.55 + vec3(t * 0.55, -t * 0.42, t * 0.36);
  vec3 q2 = p * 5.05 + vec3(-t * 0.72, t * 0.61, -t * 0.48);
  return gyroid(q1) * 0.65 + gyroid(q2) * 0.35;
}

float sdEllipsoidCore(vec3 p, vec3 r) {
  float k0 = length(p / r);
  float k1 = length(p / (r * r));
  if (k1 < 0.0001) {
    return -min(r.x, min(r.y, r.z));
  }
  return k0 * (k0 - 1.0) / k1;
}

float sdTwistedTorus(vec3 p, vec2 t, float twistFreq, float twistPhase) {
  float lenXZ = length(p.xz);
  float ang = lenXZ > 0.0001 ? atan(p.z, p.x) : 0.0;
  vec2 q = vec2(lenXZ - t.x, p.y);
  q = rot2(ang * twistFreq + twistPhase) * q;
  q.x *= 1.38;
  q.y *= 0.84;
  return length(q) - t.y;
}

float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a;
  vec3 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.0001), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

vec4 makeOrb(float t, float phase, float speedMul, float bandPos) {
  float spec = sampleSpectrumAt(bandPos);
  float a = phase + t * (0.46 + speedMul * 0.24);
  float b = phase * 1.37 - t * (0.34 + speedMul * 0.20);
  float ax = 0.78 + spec * 0.36;
  float ay = 0.26 + spec * 0.24;
  float az = 0.36 + spec * 0.26;
  float rad = 0.16 + spec * 0.12 + uBass * 0.04;
  return vec4(cos(a) * ax, sin(a * 0.85 + 0.4) * ay, sin(b) * az, rad);
}

void prepareSceneState() {
  float t = uTime;
  // Staggered phase offsets keep the frozen uTime = 0 reduced-motion pose balanced instead of collapsing to the origin.
  gOrb0 = makeOrb(t, 0.00, 0.15, 0.06);
  gOrb1 = makeOrb(t, 1.15, 0.32, 0.20);
  gOrb2 = makeOrb(t, 2.35, 0.48, 0.36);
  gOrb3 = makeOrb(t, 3.60, 0.65, 0.54);
  gOrb4 = makeOrb(t, 4.75, 0.82, 0.72);
  gOrb5 = makeOrb(t, 5.65, 0.98, 0.88);

  gCoreScale = vec3(
    0.72 + uBass * 0.16,
    0.49 + uOverall * 0.14,
    0.53 + uMid * 0.14
  );
  gCoreMinAxis = min(gCoreScale.x, min(gCoreScale.y, gCoreScale.z));
  gTorusMajor = 0.92 + uMid * 0.14;
  gTorusMinor = 0.092 + uBass * 0.034;
  gFilamentRadius = 0.072 + uOverall * 0.034;

  gCoreRotXZ = rot2(t * 0.35);
  gCoreRotXY = rot2(sin(t * 0.42) * 0.22);
  gTorusRotXY = rot2(0.28 + sin(t * 0.31) * 0.18);
  gTorusRotYZ = rot2(0.42 + cos(t * 0.27) * 0.16);
  gFilamentRotXY = rot2(0.18 * sin(t * 0.48) - 0.14);
}

float mapScene(vec3 p) {
  float t = uTime;

  vec3 cp = p;
  cp.xz = gCoreRotXZ * cp.xz;
  cp.xy = gCoreRotXY * cp.xy;
  float d = sdEllipsoidCore(cp, gCoreScale);
  d = max(d, -gCoreMinAxis * 1.45);

  float k = 0.38 + uOverall * 0.10;
  d = smin(d, length(p - gOrb0.xyz) - gOrb0.w, k);
  d = smin(d, length(p - gOrb1.xyz) - gOrb1.w, k);
  d = smin(d, length(p - gOrb2.xyz) - gOrb2.w, k);
  d = smin(d, length(p - gOrb3.xyz) - gOrb3.w, k);
  d = smin(d, length(p - gOrb4.xyz) - gOrb4.w, k);
  d = smin(d, length(p - gOrb5.xyz) - gOrb5.w, k);

  vec3 tp = p;
  tp.xy = gTorusRotXY * tp.xy;
  tp.yz = gTorusRotYZ * tp.yz;
  float dTorus = sdTwistedTorus(
    tp,
    vec2(gTorusMajor, gTorusMinor),
    2.0,
    t * 0.85 + 0.5
  ) * 0.72;
  d = smin(d, dTorus, 0.28);

  vec3 fp = p;
  fp.xy = gFilamentRotXY * fp.xy;
  fp.y -= 0.23 * sin(fp.x * 2.35 + t * 1.15 + 0.4) * (0.85 + uMid * 0.42);
  fp.z -= 0.21 * cos(fp.x * 1.95 - t * 0.90 + 0.2) * (0.85 + uTreble * 0.38);
  float rPinch = gFilamentRadius + 0.026 * cos(fp.x * 2.4 + t * 0.7);
  float dFilament = sdCapsule(
    fp,
    vec3(-1.16, 0.0, 0.0),
    vec3(1.16, 0.0, 0.0),
    rPinch
  ) * 0.68;
  d = smin(d, dFilament, 0.24);

  float waveArg = clamp(p.x * 0.34 + 0.5, 0.0, 1.0);
  float waveDisp = sampleWaveAt(waveArg) * (0.042 * uPlaying);
  float gyroDisp = ferrofluidField(p, t) * (0.020 + uBass * 0.026 + uTreble * 0.016);
  float dispMask = 1.0 - smoothstep(0.15, 0.65, abs(d));
  return d + (gyroDisp + waveDisp) * dispMask;
}

vec2 intersectEllipsoid(vec3 ro, vec3 rd, vec3 r) {
  vec3 roN = ro / r;
  vec3 rdN = rd / r;
  float a = dot(rdN, rdN);
  float b = dot(roN, rdN);
  float c = dot(roN, roN) - 1.0;
  float disc = b * b - a * c;
  if (disc < 0.0) {
    return vec2(-1.0, -1.0);
  }
  float s = sqrt(disc);
  return vec2((-b - s) / a, (-b + s) / a);
}

// 4-tap tetrahedral finite-difference gradient using unit sign vectors to avoid small-magnitude precision loss.
vec3 estimateSdfNormal(vec3 p) {
  const vec2 k = vec2(1.0, -1.0);
  const float h = 0.0022;
  vec3 n =
    k.xyy * mapScene(p + k.xyy * h) +
    k.yyx * mapScene(p + k.yyx * h) +
    k.yxy * mapScene(p + k.yxy * h) +
    k.xxx * mapScene(p + k.xxx * h);
  float nLen = length(n);
  return nLen > 0.00001 ? n / nLen : vec3(0.0, 1.0, 0.0);
}

vec3 studioEnv(vec3 r) {
  vec3 deepSapphire = vec3(0.016, 0.047, 0.102);
  vec3 midSapphire = vec3(0.031, 0.098, 0.212);
  vec3 cobaltGlow = vec3(0.106, 0.447, 0.910);
  vec3 iceCyan = vec3(0.400, 0.851, 1.000);
  vec3 silverBand = vec3(0.784, 0.863, 0.949);
  vec3 pearlWhite = vec3(0.933, 0.965, 1.000);

  vec3 col = mix(deepSapphire, midSapphire, smoothstep(-0.75, 0.65, r.y));

  float overheadStrip =
    smoothstep(0.28, 0.86, r.y) *
    (1.0 - smoothstep(0.18, 0.72, abs(r.x))) *
    (1.0 - smoothstep(0.35, 0.92, abs(r.z)));
  float secondaryArc =
    smoothstep(0.42, 0.92, r.y) *
    smoothstep(0.22, 0.68, abs(r.x));
  float horizonMask = 1.0 - smoothstep(0.01, 0.22, abs(r.y));
  float horizonSweep = 0.55 + 0.45 * cos(r.x * 5.2 + r.z * 3.1);
  float sideRim = smoothstep(0.35, 0.90, abs(r.x)) * (1.0 - smoothstep(0.25, 0.88, abs(r.y)));
  float frontSoftbox =
    smoothstep(0.55, 0.92, r.z) *
    (1.0 - smoothstep(0.20, 0.75, abs(r.y)));

  col = mix(col, silverBand, horizonMask * horizonSweep * 0.82);
  col += cobaltGlow * sideRim * (0.65 + uMid * 0.35);
  col += iceCyan * pow(sideRim, 2.0) * (0.55 + uTreble * 0.45);
  col += pearlWhite * overheadStrip * 1.45;
  col += silverBand * secondaryArc * 0.68;
  col += pearlWhite * frontSoftbox * 0.95;

  float floorRipple = smoothstep(-0.88, -0.22, r.y) * (1.0 - smoothstep(-0.18, 0.12, r.y));
  col += cobaltGlow * floorRipple * 0.24;

  return col;
}

vec3 shadeBackdrop(vec2 p, float t) {
  vec3 abyss = vec3(0.014, 0.043, 0.098);
  vec3 navy = vec3(0.032, 0.102, 0.220);
  vec3 cobalt = vec3(0.106, 0.447, 0.910);
  vec3 cyan = vec3(0.400, 0.851, 1.000);
  vec3 pearl = vec3(0.920, 0.960, 1.000);

  float rad = length(p * vec2(0.55, 0.92));
  vec3 bg = mix(navy, abyss, smoothstep(0.15, 1.45, rad));

  vec2 q = p * 1.35;
  q += 0.28 * vec2(sin(q.y * 1.8 + t * 0.32), cos(q.x * 1.6 - t * 0.28));
  float causticWave = 0.5 + 0.5 * sin(q.x * 2.4 + sin(q.y * 2.1 + t * 0.4));
  float causticRibbon = pow(causticWave, 3.0) * (1.0 - smoothstep(0.25, 1.55, rad));
  bg += mix(cobalt, cyan, 0.45) * causticRibbon * (0.14 + uOverall * 0.16);

  float specGlow = sampleSpectrumAt(vUv.x);
  float horizonFade = 1.0 - smoothstep(0.08, 0.92, abs(p.y));
  bg += cobalt * specGlow * horizonFade * (0.18 + uPlaying * 0.14);

  float waveSample = sampleWaveAt(vUv.x);
  float silkAmp = mix(0.06, 0.34, uPlaying);
  float waveY =
    waveSample * silkAmp +
    0.04 * sin(p.x * 2.4 - t * 1.1) * (1.0 - uReducedMotion * 0.6);
  float waveLine = 1.0 - smoothstep(0.004, 0.034, abs(p.y - waveY));
  bg += mix(cyan, pearl, 0.45) * waveLine * (0.24 + uPlaying * 0.36);

  float harmY =
    -0.18 +
    specGlow * 0.26 * (0.35 + uPlaying * 0.65) +
    0.03 * cos(p.x * 3.1 + t * 0.85);
  float harmLine = 1.0 - smoothstep(0.006, 0.060, abs(p.y - harmY));
  bg += cobalt * harmLine * (0.12 + uPlaying * 0.22);

  return bg;
}

vec3 filmicToneMap(vec3 c) {
  return clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  // Use vUv + CSS uResolution instead of gl_FragCoord to avoid DPR miscentering when WebGLRenderer scales up to 2x.
  vec2 uv = vUv * 2.0 - 1.0;
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = vec2(uv.x * aspect, uv.y);

  prepareSceneState();

  float focal = mix(1.42, 2.15, smoothstep(0.65, 1.35, aspect));
  vec3 ro = vec3(0.0, 0.03, 3.65);
  vec3 rd = normalize(vec3(p, -focal));

  vec3 col = shadeBackdrop(p, uTime);
  vec2 hitBounds = intersectEllipsoid(ro, rd, BOUND_RADII);

  if (hitBounds.y > 0.0) {
    float tNear = max(0.0, hitBounds.x);
    float tFar = hitBounds.y;

    if (tFar > tNear) {
      float t = tNear;
      float minDist = 100.0;
      bool hit = false;

      for (int i = 0; i < MAX_STEPS; i++) {
        vec3 pos = ro + rd * t;
        float d = mapScene(pos);
        minDist = min(minDist, d);
        if (d < HIT_EPS) {
          hit = true;
          break;
        }
        t += d * STEP_SCALE;
        if (t > tFar) {
          break;
        }
      }

      if (hit) {
        vec3 pos = ro + rd * t;
        vec3 n = estimateSdfNormal(pos);
        vec3 r = reflect(rd, n);

        float ao = clamp(
          0.55 +
          0.25 * (mapScene(pos + n * 0.08) / 0.08) +
          0.20 * (mapScene(pos + n * 0.22) / 0.22),
          0.18,
          1.0
        );

        float ndotv = clamp(dot(n, -rd), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, 3.2);

        vec3 env = studioEnv(r);
        vec3 film = 0.52 + 0.48 * cos(
          6.28318 * (
            vec3(0.58, 0.72, 0.88) +
            fresnel * 1.15 +
            uTime * 0.04 +
            uTreble * 0.35 +
            vec3(0.0, 0.12, 0.24)
          )
        );
        float iridStrength = (0.18 + uTreble * 0.45 + uOverall * 0.15) * fresnel;

        vec3 keyDir = normalize(vec3(0.45, 0.78, 0.62));
        vec3 halfVec = normalize(keyDir - rd);
        float specGlint = pow(max(dot(n, halfVec), 0.0), 96.0);

        vec3 chrome = env * mix(0.32, 1.05, ao);
        chrome = mix(chrome, env * film * 1.25, iridStrength);
        chrome += vec3(0.95, 0.98, 1.00) * specGlint * 1.15;
        chrome += vec3(0.40, 0.85, 1.00) * fresnel * (0.28 + uBass * 0.24);

        col = chrome;
      } else {
        // Attenuate halo on grazing chords so glow reaches 0 at the bounding ellipsoid silhouette with no seam.
        float chordFade = smoothstep(0.0, 0.45, tFar - tNear);
        float haloFalloff = exp(-minDist * 7.2) * (1.0 - smoothstep(0.02, 0.65, minDist));
        float halo = haloFalloff * chordFade;
        vec3 haloTint = mix(vec3(0.11, 0.45, 0.91), vec3(0.55, 0.90, 1.00), 0.55 + uTreble * 0.35);
        col += haloTint * halo * (0.65 + uOverall * 0.55);
      }
    }
  }

  float vignette = 1.0 - smoothstep(0.35, 1.55, length(uv)) * 0.32;
  col *= vignette;
  col = filmicToneMap(col);

  gl_FragColor = vec4(col, 1.0);
}
`;

function stepSmoothValue(
  prev: number,
  target: number,
  safeDelta: number,
  attackRate: number,
  releaseRate: number,
): number {
  const rate = target >= prev ? attackRate : releaseRate;
  const alpha = safeDelta > 0 ? Math.min(1, safeDelta * rate) : 0;
  const next = prev + (target - prev) * alpha;
  return Number.isFinite(next) ? clampUnit(next) : 0;
}

function stepSignedWaveValue(
  prev: number,
  target: number,
  safeDelta: number,
  attackRate: number,
  releaseRate: number,
): number {
  // Compare magnitudes so negative waveform excursions attack and release symmetrically with positive peaks.
  const rate = Math.abs(target) >= Math.abs(prev) ? attackRate : releaseRate;
  const alpha = safeDelta > 0 ? Math.min(1, safeDelta * rate) : 0;
  const next = prev + (target - prev) * alpha;
  if (!Number.isFinite(next)) {
    return 0;
  }
  return Math.max(-1, Math.min(1, next));
}

function packAudioVec4s(
  source: Float32Array,
  target: THREE.Vector4[],
): void {
  for (let i = 0; i < AUDIO_VEC_COUNT; i++) {
    const base = i * 4;
    target[i].set(
      source[base],
      source[base + 1],
      source[base + 2],
      source[base + 3],
    );
  }
}

/**
 * Creates the signature "Liquid Chrome" visualizer: a fullscreen pure-GLSL
 * raymarched liquid-mercury metaball sculpture with studio softbox reflections,
 * thin-film Fresnel iridescence, and a domain-warped acoustic silk backdrop.
 */
export function createLiquidChromeVisualizer(): ThreeVisualizerPlugin {
  return {
    kind: '3d',
    id: 'liquid-chrome',
    name: 'Liquid Chrome',
    description:
      'Raymarched Y2K liquid-mercury metaball sculpture and audio-reactive iridescent acoustic field',

    createScene(): ThreeVisualizerScene {
      let disposed = false;

      const scene = new THREE.Scene();
      const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

      const spectrumSmooth = new Float32Array(AUDIO_BAND_COUNT);
      const waveSmooth = new Float32Array(AUDIO_BAND_COUNT);
      const spectrumVecs = Array.from(
        { length: AUDIO_VEC_COUNT },
        () => new THREE.Vector4(0, 0, 0, 0),
      );
      const waveVecs = Array.from(
        { length: AUDIO_VEC_COUNT },
        () => new THREE.Vector4(0, 0, 0, 0),
      );

      const uniforms = {
        uTime: { value: 0 },
        uResolution: { value: new THREE.Vector2(DEFAULT_WIDTH, DEFAULT_HEIGHT) },
        uBass: { value: 0 },
        uMid: { value: 0 },
        uTreble: { value: 0 },
        uOverall: { value: 0 },
        uPlaying: { value: 0 },
        uReducedMotion: { value: 0 },
        uSpectrum: { value: spectrumVecs },
        uWave: { value: waveVecs },
      };

      const quadGeo = new THREE.PlaneGeometry(2, 2);
      const shaderMat = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });

      const quad = new THREE.Mesh(quadGeo, shaderMat);
      quad.frustumCulled = false;
      scene.add(quad);

      const energy: EnergyProfile = { bass: 0, mid: 0, treble: 0, overall: 0 };
      let bassSmooth = 0;
      let midSmooth = 0;
      let trebleSmooth = 0;
      let overallSmooth = 0;
      let playingSmooth = 0;

      function clearAudioState(): void {
        uniforms.uBass.value = 0;
        uniforms.uMid.value = 0;
        uniforms.uTreble.value = 0;
        uniforms.uOverall.value = 0;
        uniforms.uPlaying.value = 0;
        bassSmooth = 0;
        midSmooth = 0;
        trebleSmooth = 0;
        overallSmooth = 0;
        playingSmooth = 0;
        spectrumSmooth.fill(0);
        waveSmooth.fill(0);
        packAudioVec4s(spectrumSmooth, spectrumVecs);
        packAudioVec4s(waveSmooth, waveVecs);
      }

      function applyBaseline(): void {
        uniforms.uTime.value = 0;
        uniforms.uReducedMotion.value = 0;
        clearAudioState();
      }

      applyBaseline();

      return {
        scene,
        camera,

        update(frame: VisualizerFrame, deltaSec: number): void {
          if (disposed) {
            return;
          }

          const safeDelta =
            Number.isFinite(deltaSec) && deltaSec > 0
              ? Math.min(0.1, deltaSec)
              : 0;
          // Treat explicit reducedMotion or static idle probes (delta=0, paused, t=0) as a frozen non-reactive frame.
          const isReduced =
            frame.reducedMotion === true ||
            (safeDelta === 0 && !frame.isPlaying && frame.timestampMs === 0);

          if (isReduced) {
            uniforms.uReducedMotion.value = 1;
            clearAudioState();
            return;
          }

          uniforms.uReducedMotion.value = 0;

          sampleEnergyProfile(frame, energy);
          bassSmooth = stepSmoothValue(bassSmooth, energy.bass, safeDelta, 18, 7);
          midSmooth = stepSmoothValue(midSmooth, energy.mid, safeDelta, 18, 7);
          trebleSmooth = stepSmoothValue(
            trebleSmooth,
            energy.treble,
            safeDelta,
            18,
            7,
          );
          overallSmooth = stepSmoothValue(
            overallSmooth,
            energy.overall,
            safeDelta,
            18,
            7,
          );
          playingSmooth = stepSmoothValue(
            playingSmooth,
            frame.isPlaying ? 1 : 0,
            safeDelta,
            14,
            6,
          );

          uniforms.uBass.value = bassSmooth;
          uniforms.uMid.value = midSmooth;
          uniforms.uTreble.value = trebleSmooth;
          uniforms.uOverall.value = overallSmooth;
          uniforms.uPlaying.value = playingSmooth;

          for (let i = 0; i < AUDIO_BAND_COUNT; i++) {
            const targetSpec = frame.isPlaying
              ? sampleBandPeak(frame.frequencyData, i, AUDIO_BAND_COUNT)
              : 0;
            spectrumSmooth[i] = stepSmoothValue(
              spectrumSmooth[i],
              targetSpec,
              safeDelta,
              18,
              7,
            );

            const targetWave = frame.isPlaying
              ? sampleWaveformOffset(frame.timeDomainData, i, AUDIO_BAND_COUNT)
              : 0;
            waveSmooth[i] = stepSignedWaveValue(
              waveSmooth[i],
              targetWave,
              safeDelta,
              18,
              9,
            );
          }

          packAudioVec4s(spectrumSmooth, spectrumVecs);
          packAudioVec4s(waveSmooth, waveVecs);

          if (safeDelta > 0) {
            uniforms.uTime.value +=
              safeDelta *
              (0.42 +
                playingSmooth *
                  (0.48 + bassSmooth * 0.65 + trebleSmooth * 0.35));
          }
        },

        resize(width: number, height: number): void {
          if (
            disposed ||
            !Number.isFinite(width) ||
            !Number.isFinite(height) ||
            width <= 0 ||
            height <= 0
          ) {
            return;
          }
          uniforms.uResolution.value.set(width, height);
        },

        reset(): void {
          if (disposed) {
            return;
          }
          applyBaseline();
        },

        dispose(): void {
          if (disposed) {
            return;
          }
          disposed = true;
          quadGeo.dispose();
          shaderMat.dispose();
          scene.clear();
        },
      };
    },
  };
}
