import * as THREE from 'three';
import {
  sampleEnergyProfile,
  sampleWaveformOffset,
  type EnergyProfile,
} from './audioBands';
import type {
  ThreeVisualizerPlugin,
  ThreeVisualizerScene,
  VisualizerFrame,
} from './types';

const RING_COUNT = 18;
const TUNNEL_DEPTH = 36;
const RING_SPACING = TUNNEL_DEPTH / RING_COUNT;
const FRONT_Z = 4;
const BACK_Z = FRONT_Z - TUNNEL_DEPTH;
const RIBBON_POINTS = 64;
const DEFAULT_ASPECT = 960 / 360;

/**
 * Creates the "Holo Tunnel" 3D visualizer: 18 octagonal chrome and cyan wireframe
 * rings flying toward the camera with a live 64-vertex 3D waveform ribbon.
 */
export function createHoloTunnelVisualizer(): ThreeVisualizerPlugin {
  return {
    kind: '3d',
    id: 'holo-tunnel',
    name: 'Holo Tunnel',
    description:
      '18 octagonal metallic/wireframe tunnel rings with a live 64-vertex 3D waveform ribbon',

    createScene(): ThreeVisualizerScene {
      const disposables: Array<{ dispose(): void }> = [];
      let disposed = false;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x040c1a);
      scene.fog = new THREE.FogExp2(0x040c1a, 0.036);

      const camera = new THREE.PerspectiveCamera(58, DEFAULT_ASPECT, 0.1, 90);
      camera.position.set(0, 0, 5.2);
      camera.lookAt(0, 0, -24);
      camera.updateProjectionMatrix();

      const ambientLight = new THREE.AmbientLight(0x4c79bd, 0.9);
      const keyLight = new THREE.DirectionalLight(0xffffff, 2.1);
      keyLight.position.set(3, 5, 6);
      const tunnelLight = new THREE.PointLight(0x00c8ff, 2.3, 38);
      tunnelLight.position.set(0, 0, -8);
      scene.add(ambientLight, keyLight, tunnelLight);

      // 18 octagonal metallic & wireframe tunnel rings
      const ringGeo = new THREE.TorusGeometry(2.55, 0.045, 6, 8);
      const ringChromeMat = new THREE.MeshStandardMaterial({
        color: 0xdbe8fa,
        emissive: 0x0b3a82,
        emissiveIntensity: 0.4,
        metalness: 0.9,
        roughness: 0.2,
      });
      const ringWireMat = new THREE.MeshBasicMaterial({
        color: 0x33c9ff,
        wireframe: true,
        transparent: true,
        opacity: 0.85,
      });
      disposables.push(ringGeo, ringChromeMat, ringWireMat);

      const rings: THREE.Mesh[] = [];
      const ringBaseZ = new Float32Array(RING_COUNT);
      for (let i = 0; i < RING_COUNT; i++) {
        const z = FRONT_Z - i * RING_SPACING;
        ringBaseZ[i] = z;
        const ring = new THREE.Mesh(
          ringGeo,
          i % 2 === 0 ? ringChromeMat : ringWireMat,
        );
        ring.position.set(0, 0, z);
        ring.rotation.z = i * 0.14;
        rings.push(ring);
        scene.add(ring);
      }

      // Pre-allocated 64-vertex 3D time-domain waveform ribbon + centerline trace
      const ribbonPositions = new Float32Array(RIBBON_POINTS * 2 * 3);
      const ribbonIndices: number[] = [];
      for (let i = 0; i < RIBBON_POINTS - 1; i++) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        ribbonIndices.push(a, c, b, b, c, d);
      }
      const ribbonGeo = new THREE.BufferGeometry();
      const ribbonPosAttr = new THREE.BufferAttribute(ribbonPositions, 3);
      ribbonGeo.setAttribute('position', ribbonPosAttr);
      ribbonGeo.setIndex(ribbonIndices);

      const ribbonMat = new THREE.MeshBasicMaterial({
        color: 0x1b8cff,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.72,
      });
      disposables.push(ribbonGeo, ribbonMat);
      const ribbonMesh = new THREE.Mesh(ribbonGeo, ribbonMat);
      ribbonMesh.frustumCulled = false;
      scene.add(ribbonMesh);

      const tracePositions = new Float32Array(RIBBON_POINTS * 3);
      const traceGeo = new THREE.BufferGeometry();
      const tracePosAttr = new THREE.BufferAttribute(tracePositions, 3);
      traceGeo.setAttribute('position', tracePosAttr);
      const traceMat = new THREE.LineBasicMaterial({
        color: 0xeef6ff,
      });
      disposables.push(traceGeo, traceMat);
      const traceLine = new THREE.Line(traceGeo, traceMat);
      traceLine.frustumCulled = false;
      scene.add(traceLine);

      const energy: EnergyProfile = { bass: 0, mid: 0, treble: 0, overall: 0 };
      let phase = 0;
      let bassSmooth = 0;

      function updateRibbonVertices(
        frame: VisualizerFrame,
        playing: boolean,
      ): void {
        const halfWidth = 0.09 + energy.treble * 0.11;
        const swayAmp = playing ? 0.35 + energy.mid * 0.75 : 0.18;
        const waveAmp = playing ? 1.35 : 0;

        for (let i = 0; i < RIBBON_POINTS; i++) {
          const t = i / (RIBBON_POINTS - 1);
          const z = 3.2 - t * 28;
          const wave = playing
            ? sampleWaveformOffset(frame.timeDomainData, i, RIBBON_POINTS)
            : 0;

          const centerX =
            Math.sin(t * Math.PI * 3 + phase) * swayAmp + wave * 0.55;
          const centerY =
            wave * waveAmp +
            Math.cos(t * Math.PI * 2 + phase * 0.7) * (playing ? 0.22 : 0.08);

          const leftOffset = i * 6;
          ribbonPositions[leftOffset] = centerX - halfWidth;
          ribbonPositions[leftOffset + 1] = centerY;
          ribbonPositions[leftOffset + 2] = z;

          ribbonPositions[leftOffset + 3] = centerX + halfWidth;
          ribbonPositions[leftOffset + 4] = centerY;
          ribbonPositions[leftOffset + 5] = z;

          const traceOffset = i * 3;
          tracePositions[traceOffset] = centerX;
          tracePositions[traceOffset + 1] = centerY;
          tracePositions[traceOffset + 2] = z;
        }

        ribbonPosAttr.needsUpdate = true;
        tracePosAttr.needsUpdate = true;
      }

      const silentInitFrame: VisualizerFrame = {
        width: 960,
        height: 360,
        frequencyData: new Uint8Array(0),
        timeDomainData: new Uint8Array(0),
        isPlaying: false,
        timestampMs: 0,
      };

      function applyBaseline(): void {
        phase = 0;
        bassSmooth = 0;
        energy.bass = 0;
        energy.mid = 0;
        energy.treble = 0;
        energy.overall = 0;
        for (let i = 0; i < RING_COUNT; i++) {
          rings[i].position.z = ringBaseZ[i];
          rings[i].rotation.z = i * 0.14;
          rings[i].scale.set(1, 1, 1);
        }
        tunnelLight.intensity = 2.3;
        ringChromeMat.emissiveIntensity = 0.4;
        updateRibbonVertices(silentInitFrame, false);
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
          sampleEnergyProfile(frame, energy);

          const blend = safeDelta > 0 ? Math.min(1, safeDelta * 16) : 0.35;
          bassSmooth += (energy.bass - bassSmooth) * blend;

          const forwardDelta =
            safeDelta > 0 ? safeDelta * (5.2 + bassSmooth * 14.5) : 0;
          if (safeDelta > 0) {
            phase += safeDelta * (1.2 + energy.overall * 2.8);
          }

          const ringScale = 1 + bassSmooth * 0.24;
          for (let i = 0; i < RING_COUNT; i++) {
            const ring = rings[i];
            let nextZ = ring.position.z + forwardDelta;
            if (nextZ > FRONT_Z) {
              nextZ = BACK_Z + ((nextZ - FRONT_Z) % TUNNEL_DEPTH);
            }
            ring.position.z = nextZ;
            ring.rotation.z =
              i * 0.14 + phase * (0.28 + bassSmooth * 0.45) * (i % 2 === 0 ? 1 : -1);
            ring.scale.set(ringScale, ringScale, 1);
          }

          updateRibbonVertices(frame, frame.isPlaying);
          tunnelLight.intensity = 2.3 + bassSmooth * 3.8;
          ringChromeMat.emissiveIntensity = 0.4 + energy.overall * 0.5;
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
          camera.aspect = width / height;
          camera.updateProjectionMatrix();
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
          for (const item of disposables) {
            item.dispose();
          }
          scene.clear();
        },
      };
    },
  };
}
