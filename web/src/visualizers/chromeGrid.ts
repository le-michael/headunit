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

const TOWER_COUNT = 24;
const FLOOR_SIZE = 34;
const FLOOR_SEGMENTS = 24;
const FLOOR_CELL_STEP = FLOOR_SIZE / FLOOR_SEGMENTS;
const DEFAULT_ASPECT = 640 / 148;
const BASE_TOWER_SCALE = 0.18;

/**
 * Creates the "Chrome Horizon" 3D visualizer: a scrolling cyan wireframe floor,
 * 24 metallic-chrome and cobalt FFT towers with peak caps, and a pulsing horizon halo.
 */
export function createChromeGridVisualizer(): ThreeVisualizerPlugin {
  return {
    kind: '3d',
    id: 'chrome-grid',
    name: 'Chrome Horizon',
    description:
      'Scrolling cyan wireframe perspective floor, 24 chrome/cobalt FFT towers, and pulsing horizon halo',

    createScene(): ThreeVisualizerScene {
      const disposables: Array<{ dispose(): void }> = [];
      let disposed = false;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x040c1a);
      scene.fog = new THREE.FogExp2(0x040c1a, 0.042);

      const camera = new THREE.PerspectiveCamera(48, DEFAULT_ASPECT, 0.1, 80);
      camera.position.set(0, 3.1, 9.8);
      camera.lookAt(0, 0.9, -4);
      camera.updateProjectionMatrix();

      const ambientLight = new THREE.AmbientLight(0x4a7cc7, 0.95);
      const keyLight = new THREE.DirectionalLight(0xeef6ff, 2.3);
      keyLight.position.set(4, 9, 6);
      const rimLight = new THREE.DirectionalLight(0x1b72e8, 1.5);
      rimLight.position.set(-6, 4, 2);
      const pulseLight = new THREE.PointLight(0x00d4ff, 2.0, 26);
      pulseLight.position.set(0, 2.2, -2);
      scene.add(ambientLight, keyLight, rimLight, pulseLight);

      // Dark reflective floor plate beneath the scrolling wireframe grid
      const baseFloorGeo = new THREE.PlaneGeometry(FLOOR_SIZE, FLOOR_SIZE);
      baseFloorGeo.rotateX(-Math.PI / 2);
      const baseFloorMat = new THREE.MeshStandardMaterial({
        color: 0x051126,
        metalness: 0.78,
        roughness: 0.24,
      });
      disposables.push(baseFloorGeo, baseFloorMat);
      const baseFloor = new THREE.Mesh(baseFloorGeo, baseFloorMat);
      baseFloor.position.set(0, -0.07, -5);
      scene.add(baseFloor);

      // Scrolling cyan wireframe grid floor
      const gridGeo = new THREE.PlaneGeometry(
        FLOOR_SIZE,
        FLOOR_SIZE,
        FLOOR_SEGMENTS,
        FLOOR_SEGMENTS,
      );
      gridGeo.rotateX(-Math.PI / 2);
      const gridMat = new THREE.MeshBasicMaterial({
        color: 0x1b8cff,
        wireframe: true,
        transparent: true,
        opacity: 0.48,
      });
      disposables.push(gridGeo, gridMat);
      const gridFloor = new THREE.Mesh(gridGeo, gridMat);
      gridFloor.position.set(0, -0.04, -5);
      scene.add(gridFloor);

      // 24 metallic-chrome & cobalt FFT towers anchored at y = 0
      const towerGeo = new THREE.BoxGeometry(0.4, 1, 0.56);
      towerGeo.translate(0, 0.5, 0);
      const capGeo = new THREE.BoxGeometry(0.42, 0.08, 0.58);
      const chromeMat = new THREE.MeshStandardMaterial({
        color: 0xdce9fa,
        emissive: 0x0e3168,
        emissiveIntensity: 0.35,
        metalness: 0.9,
        roughness: 0.18,
      });
      const cobaltMat = new THREE.MeshStandardMaterial({
        color: 0x3aa8ff,
        emissive: 0x0b4fc4,
        emissiveIntensity: 0.48,
        metalness: 0.74,
        roughness: 0.22,
      });
      const capMat = new THREE.MeshBasicMaterial({
        color: 0xeef6ff,
      });
      disposables.push(towerGeo, capGeo, chromeMat, cobaltMat, capMat);

      const towers: THREE.Mesh[] = [];
      const caps: THREE.Mesh[] = [];
      const towerLevels = new Float32Array(TOWER_COUNT);
      const capLevels = new Float32Array(TOWER_COUNT);
      const spanX = 11.4;
      const stepX = spanX / (TOWER_COUNT - 1);

      for (let i = 0; i < TOWER_COUNT; i++) {
        const x = -spanX / 2 + i * stepX;
        const z = -1.6 - Math.abs(i - (TOWER_COUNT - 1) / 2) * 0.14;
        const tower = new THREE.Mesh(
          towerGeo,
          i % 2 === 0 ? chromeMat : cobaltMat,
        );
        tower.position.set(x, 0, z);
        tower.scale.set(1, BASE_TOWER_SCALE, 1);

        const cap = new THREE.Mesh(capGeo, capMat);
        cap.position.set(x, BASE_TOWER_SCALE + 0.08, z);

        towers.push(tower);
        caps.push(cap);
        scene.add(tower, cap);
      }

      // Bass-pulsing ice-white horizon ring and secondary cobalt outer ring
      const innerHaloGeo = new THREE.TorusGeometry(2.55, 0.06, 12, 48);
      const innerHaloMat = new THREE.MeshBasicMaterial({
        color: 0xe6f4ff,
        transparent: true,
        opacity: 0.88,
      });
      const outerHaloGeo = new THREE.TorusGeometry(3.15, 0.035, 10, 48);
      const outerHaloMat = new THREE.MeshBasicMaterial({
        color: 0x2694ff,
        transparent: true,
        opacity: 0.72,
      });
      disposables.push(innerHaloGeo, innerHaloMat, outerHaloGeo, outerHaloMat);

      const innerHalo = new THREE.Mesh(innerHaloGeo, innerHaloMat);
      innerHalo.position.set(0, 1.55, -6.5);
      const outerHalo = new THREE.Mesh(outerHaloGeo, outerHaloMat);
      outerHalo.position.set(0, 1.55, -7.1);
      scene.add(innerHalo, outerHalo);

      const energy: EnergyProfile = { bass: 0, mid: 0, treble: 0, overall: 0 };
      let scrollOffset = 0;
      let phase = 0;
      let bassSmooth = 0;

      function applyBaseline(): void {
        scrollOffset = 0;
        phase = 0;
        bassSmooth = 0;
        towerLevels.fill(0);
        capLevels.fill(0);
        gridFloor.position.z = -5;
        for (let i = 0; i < TOWER_COUNT; i++) {
          towers[i].scale.y = BASE_TOWER_SCALE;
          caps[i].position.y = BASE_TOWER_SCALE + 0.08;
        }
        innerHalo.scale.set(1, 1, 1);
        innerHalo.rotation.set(0, 0, 0);
        outerHalo.scale.set(1, 1, 1);
        outerHalo.rotation.set(0, 0, 0);
        pulseLight.intensity = 2.0;
        chromeMat.emissiveIntensity = 0.35;
        cobaltMat.emissiveIntensity = 0.48;
      }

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

          if (safeDelta > 0) {
            scrollOffset =
              (scrollOffset + safeDelta * (2.2 + bassSmooth * 5.6)) %
              FLOOR_CELL_STEP;
            phase += safeDelta * (0.9 + energy.treble * 2.2);
          }
          gridFloor.position.z = -5 + scrollOffset;

          for (let i = 0; i < TOWER_COUNT; i++) {
            const target = frame.isPlaying
              ? sampleBandPeak(frame.frequencyData, i, TOWER_COUNT)
              : 0;
            const prev = towerLevels[i];
            const nextLevel =
              target >= prev
                ? prev + (target - prev) * Math.max(blend, 0.45)
                : Math.max(0, prev - (safeDelta > 0 ? safeDelta * 1.9 : 0.08));
            towerLevels[i] = nextLevel;

            if (nextLevel >= capLevels[i]) {
              capLevels[i] = nextLevel;
            } else {
              capLevels[i] = Math.max(
                nextLevel,
                capLevels[i] - (safeDelta > 0 ? safeDelta * 0.95 : 0.04),
              );
            }

            const scaleY = BASE_TOWER_SCALE + nextLevel * 3.25;
            towers[i].scale.y = scaleY;
            caps[i].position.y = BASE_TOWER_SCALE + capLevels[i] * 3.25 + 0.08;
          }

          const haloScale = 1 + bassSmooth * 0.38;
          innerHalo.scale.set(haloScale, haloScale, 1);
          innerHalo.rotation.z = phase * 0.35;
          innerHalo.rotation.x = Math.sin(phase) * 0.12 * energy.treble;

          const outerScale = 1 + energy.mid * 0.24;
          outerHalo.scale.set(outerScale, outerScale, 1);
          outerHalo.rotation.z = -phase * 0.22;

          pulseLight.intensity = 2.0 + bassSmooth * 3.8;
          chromeMat.emissiveIntensity = 0.35 + energy.overall * 0.45;
          cobaltMat.emissiveIntensity = 0.48 + energy.mid * 0.55;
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
