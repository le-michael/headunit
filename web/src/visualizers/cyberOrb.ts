import * as THREE from 'three';
import {
  sampleBandPeak,
  sampleEnergyProfile,
  type EnergyProfile,
} from './audioBands';
import type {
  ThreeVisualizerPlugin,
  ThreeVisualizerScene,
  VisualizerFrame,
} from './types';

const ORBIT_BAR_COUNT = 28;
const SATELLITE_COUNT = 10;
const DEFAULT_ASPECT = 640 / 148;
const BASE_BAR_SCALE = 0.2;

/**
 * Creates the "Cyber Core" 3D visualizer: a spinning faceted chrome icosahedron
 * inside a counter-rotating cyan wireframe cage, 28 orbiting spectrum bars,
 * and 10 drifting wireframe octahedron satellites.
 */
export function createCyberOrbVisualizer(): ThreeVisualizerPlugin {
  return {
    kind: '3d',
    id: 'cyber-orb',
    name: 'Cyber Core',
    description:
      'Spinning faceted chrome core inside a cyan wireframe cage with 28 orbiting spectrum bars',

    createScene(): ThreeVisualizerScene {
      const disposables: Array<{ dispose(): void }> = [];
      let disposed = false;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x040c1a);
      scene.fog = new THREE.FogExp2(0x040c1a, 0.036);

      const camera = new THREE.PerspectiveCamera(45, DEFAULT_ASPECT, 0.1, 80);
      camera.position.set(0, 1.45, 7.6);
      camera.lookAt(0, 0.05, 0);
      camera.updateProjectionMatrix();

      const ambientLight = new THREE.AmbientLight(0x5588cc, 0.95);
      const keyLight = new THREE.DirectionalLight(0xffffff, 2.4);
      keyLight.position.set(5, 7, 6);
      const fillLight = new THREE.DirectionalLight(0x00b8e6, 1.6);
      fillLight.position.set(-6, -3, 4);
      const coreLight = new THREE.PointLight(0x3aa8ff, 2.2, 22);
      coreLight.position.set(0, 0, 2);
      scene.add(ambientLight, keyLight, fillLight, coreLight);

      // Spinning faceted chrome icosahedron core
      const coreGeo = new THREE.IcosahedronGeometry(1.05, 1);
      const coreMat = new THREE.MeshStandardMaterial({
        color: 0xe8f2ff,
        emissive: 0x114499,
        emissiveIntensity: 0.35,
        metalness: 0.92,
        roughness: 0.15,
        flatShading: true,
      });
      disposables.push(coreGeo, coreMat);
      const coreMesh = new THREE.Mesh(coreGeo, coreMat);
      scene.add(coreMesh);

      // Counter-rotating glowing cyan wireframe cage
      const cageGeo = new THREE.IcosahedronGeometry(1.52, 1);
      const cageMat = new THREE.MeshBasicMaterial({
        color: 0x33ccff,
        wireframe: true,
        transparent: true,
        opacity: 0.72,
      });
      disposables.push(cageGeo, cageMat);
      const cageMesh = new THREE.Mesh(cageGeo, cageMat);
      scene.add(cageMesh);

      // 28 orbiting circular 3D spectrum bars
      const orbitGroup = new THREE.Group();
      scene.add(orbitGroup);

      const barGeo = new THREE.BoxGeometry(0.16, 1, 0.16);
      barGeo.translate(0, 0.5, 0);
      const barCobaltMat = new THREE.MeshStandardMaterial({
        color: 0x1b72e8,
        emissive: 0x0b4fc4,
        emissiveIntensity: 0.45,
        metalness: 0.78,
        roughness: 0.2,
      });
      const barIceMat = new THREE.MeshStandardMaterial({
        color: 0x7cd8ff,
        emissive: 0x1466b8,
        emissiveIntensity: 0.5,
        metalness: 0.85,
        roughness: 0.16,
      });
      disposables.push(barGeo, barCobaltMat, barIceMat);

      const orbitBars: THREE.Mesh[] = [];
      const barLevels = new Float32Array(ORBIT_BAR_COUNT);
      for (let i = 0; i < ORBIT_BAR_COUNT; i++) {
        const angle = (i / ORBIT_BAR_COUNT) * Math.PI * 2;
        const bar = new THREE.Mesh(
          barGeo,
          i % 2 === 0 ? barIceMat : barCobaltMat,
        );
        bar.position.set(
          Math.cos(angle) * 3.15,
          -0.35,
          Math.sin(angle) * 2.1,
        );
        bar.rotation.y = -angle;
        bar.scale.set(1, BASE_BAR_SCALE, 1);
        orbitBars.push(bar);
        orbitGroup.add(bar);
      }

      // 10 drifting wireframe octahedron satellites
      const satGeo = new THREE.OctahedronGeometry(0.24, 0);
      const satMat = new THREE.MeshBasicMaterial({
        color: 0xc2e7ff,
        wireframe: true,
        transparent: true,
        opacity: 0.78,
      });
      disposables.push(satGeo, satMat);

      const satellites: THREE.Mesh[] = [];
      const satBaseAngles = new Float32Array(SATELLITE_COUNT);
      const satRadii = new Float32Array(SATELLITE_COUNT);
      const satHeights = new Float32Array(SATELLITE_COUNT);

      for (let i = 0; i < SATELLITE_COUNT; i++) {
        const angle = (i / SATELLITE_COUNT) * Math.PI * 2;
        const radius = 3.8 + (i % 3) * 0.55;
        const height = ((i % 2 === 0 ? 1 : -1) * (0.45 + (i % 4) * 0.22));
        satBaseAngles[i] = angle;
        satRadii[i] = radius;
        satHeights[i] = height;

        const sat = new THREE.Mesh(satGeo, satMat);
        sat.position.set(
          Math.cos(angle) * radius,
          height,
          Math.sin(angle) * radius * 0.65,
        );
        satellites.push(sat);
        scene.add(sat);
      }

      const energy: EnergyProfile = { bass: 0, mid: 0, treble: 0, overall: 0 };
      let phase = 0;
      let bassSmooth = 0;
      let midSmooth = 0;

      function applyBaseline(): void {
        phase = 0;
        bassSmooth = 0;
        midSmooth = 0;
        barLevels.fill(0);
        coreMesh.rotation.set(0, 0, 0);
        coreMesh.scale.set(1, 1, 1);
        cageMesh.rotation.set(0, 0, 0);
        cageMesh.scale.set(1, 1, 1);
        orbitGroup.rotation.set(0.18, 0, 0);
        for (let i = 0; i < ORBIT_BAR_COUNT; i++) {
          orbitBars[i].scale.y = BASE_BAR_SCALE;
        }
        for (let i = 0; i < SATELLITE_COUNT; i++) {
          const angle = satBaseAngles[i];
          const radius = satRadii[i];
          satellites[i].position.set(
            Math.cos(angle) * radius,
            satHeights[i],
            Math.sin(angle) * radius * 0.65,
          );
          satellites[i].rotation.set(0, 0, 0);
          satellites[i].scale.set(1, 1, 1);
        }
        coreLight.intensity = 2.2;
        coreMat.emissiveIntensity = 0.35;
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
          midSmooth += (energy.mid - midSmooth) * blend;

          if (safeDelta > 0) {
            phase += safeDelta * (0.75 + energy.overall * 2.1);
            coreMesh.rotation.y += safeDelta * (0.85 + bassSmooth * 2.4);
            coreMesh.rotation.x += safeDelta * (0.45 + energy.treble * 1.4);
            cageMesh.rotation.y -= safeDelta * (0.65 + midSmooth * 1.9);
            cageMesh.rotation.z += safeDelta * (0.35 + energy.treble * 1.2);
            orbitGroup.rotation.y += safeDelta * (0.4 + energy.overall * 1.1);
          }

          const coreScale = 1 + bassSmooth * 0.36;
          coreMesh.scale.set(coreScale, coreScale, coreScale);

          const cageScale = 1 + midSmooth * 0.24;
          cageMesh.scale.set(cageScale, cageScale, cageScale);

          orbitGroup.rotation.x = 0.18 + Math.sin(phase * 0.8) * 0.08;

          for (let i = 0; i < ORBIT_BAR_COUNT; i++) {
            const target = frame.isPlaying
              ? sampleBandPeak(frame.frequencyData, i, ORBIT_BAR_COUNT)
              : 0;
            const prev = barLevels[i];
            const nextLevel =
              target >= prev
                ? prev + (target - prev) * Math.max(blend, 0.45)
                : Math.max(0, prev - (safeDelta > 0 ? safeDelta * 1.8 : 0.08));
            barLevels[i] = nextLevel;
            orbitBars[i].scale.y = BASE_BAR_SCALE + nextLevel * 1.75;
          }

          for (let i = 0; i < SATELLITE_COUNT; i++) {
            const angle = satBaseAngles[i] + phase * (0.35 + (i % 3) * 0.12);
            const radius = satRadii[i] + bassSmooth * 0.35;
            const y =
              satHeights[i] + Math.sin(phase * 1.3 + i) * (0.14 + energy.treble * 0.35);
            satellites[i].position.set(
              Math.cos(angle) * radius,
              y,
              Math.sin(angle) * radius * 0.65,
            );
            satellites[i].rotation.x = phase + i * 0.5;
            satellites[i].rotation.y = -phase * 0.8 + i * 0.3;
            const satScale = 1 + energy.treble * 0.45;
            satellites[i].scale.set(satScale, satScale, satScale);
          }

          coreLight.intensity = 2.2 + bassSmooth * 3.6;
          coreMat.emissiveIntensity = 0.35 + energy.overall * 0.55;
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
