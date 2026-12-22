import * as THREE from 'three';
import type { EnvironmentSettings, LightPresetId, SceneLightData } from './types';

/**
 * Converts a color temperature in Kelvin (1500K - 12000K) to a hex color string.
 * Based on Tanner Helland's blackbody approximation.
 */
export function kelvinToHex(kelvin: number): string {
  const temp = THREE.MathUtils.clamp(kelvin, 1500, 12000) / 100;
  let r: number;
  let g: number;
  let b: number;

  if (temp <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(temp) - 161.1195681661;
    b = temp <= 19 ? 0 : 138.5177312231 * Math.log(temp - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(temp - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(temp - 60, -0.0755148492);
    b = 255;
  }

  const clampByte = (v: number) =>
    Math.round(THREE.MathUtils.clamp(v, 0, 255))
      .toString(16)
      .padStart(2, '0');

  return `#${clampByte(r)}${clampByte(g)}${clampByte(b)}`;
}

export function createDefaultEnvironment(): EnvironmentSettings {
  return {
    envIntensity: 0.55,
    envRotation: 0,
    backgroundMode: 'gradient',
    bgColor: '#161922',
    bgGradientTop: '#1d222e',
    bgGradientBottom: '#0f1117',
    showGround: true,
    groundShadowCatcher: false,
    groundColor: '#1c2029',
    showGrid: true,
    shadowQuality: 'high',
  };
}

export function createLightPreset(preset: LightPresetId): SceneLightData[] {
  switch (preset) {
    case 'rembrandt':
      return [
        {
          id: 'key',
          name: 'Rembrandt Key',
          type: 'spot',
          enabled: true,
          color: '#ffebd2',
          kelvin: 4400,
          useKelvin: true,
          intensity: 18,
          position: [2.4, 2.7, 2.2],
          target: [0, 1.15, 0],
          castShadow: true,
          shadowRadius: 3,
          angle: 38,
          penumbra: 0.55,
          width: 2,
          height: 2,
        },
        {
          id: 'fill',
          name: 'Subtle Cool Fill',
          type: 'directional',
          enabled: true,
          color: '#88a6d9',
          kelvin: 7800,
          useKelvin: true,
          intensity: 0.35,
          position: [-3, 1.4, 2],
          target: [0, 1, 0],
          castShadow: false,
          shadowRadius: 2,
          angle: 45,
          penumbra: 0.5,
          width: 2,
          height: 2,
        },
      ];

    case 'rim':
      return [
        {
          id: 'rim-main',
          name: 'Strong Rim Backlight',
          type: 'spot',
          enabled: true,
          color: '#ffffff',
          kelvin: 5600,
          useKelvin: false,
          intensity: 26,
          position: [-0.4, 2.5, -2.8],
          target: [0, 1.1, 0],
          castShadow: true,
          shadowRadius: 3,
          angle: 48,
          penumbra: 0.45,
          width: 2,
          height: 2,
        },
        {
          id: 'rim-kicker',
          name: 'Edge Kicker',
          type: 'directional',
          enabled: true,
          color: '#c7dcff',
          kelvin: 7200,
          useKelvin: true,
          intensity: 0.6,
          position: [2.5, 1.5, -2.0],
          target: [0, 1, 0],
          castShadow: false,
          shadowRadius: 2,
          angle: 45,
          penumbra: 0.5,
          width: 2,
          height: 2,
        },
      ];

    case 'top':
      return [
        {
          id: 'top-spot',
          name: 'Overhead Sculpt',
          type: 'spot',
          enabled: true,
          color: '#fff6ea',
          kelvin: 5000,
          useKelvin: true,
          intensity: 24,
          position: [0.1, 4.0, 0.35],
          target: [0, 1.0, 0],
          castShadow: true,
          shadowRadius: 4,
          angle: 42,
          penumbra: 0.6,
          width: 2,
          height: 2,
        },
        {
          id: 'bounce',
          name: 'Floor Bounce',
          type: 'point',
          enabled: true,
          color: '#b7c4db',
          kelvin: 6500,
          useKelvin: false,
          intensity: 1.5,
          position: [0, 0.3, 2.0],
          target: [0, 1, 0],
          castShadow: false,
          shadowRadius: 2,
          angle: 45,
          penumbra: 0.5,
          width: 2,
          height: 2,
        },
      ];

    case 'dramaticSide':
      return [
        {
          id: 'side-key',
          name: 'Hard Side Key',
          type: 'directional',
          enabled: true,
          color: '#fff2e0',
          kelvin: 4800,
          useKelvin: true,
          intensity: 2.8,
          position: [4.2, 1.6, 0.3],
          target: [0, 1, 0],
          castShadow: true,
          shadowRadius: 1.5,
          angle: 40,
          penumbra: 0.3,
          width: 2,
          height: 2,
        },
        {
          id: 'side-rim',
          name: 'Cool Edge',
          type: 'directional',
          enabled: true,
          color: '#6b8ec9',
          kelvin: 8500,
          useKelvin: true,
          intensity: 0.55,
          position: [-3.5, 1.8, -1.5],
          target: [0, 1, 0],
          castShadow: false,
          shadowRadius: 2,
          angle: 40,
          penumbra: 0.5,
          width: 2,
          height: 2,
        },
      ];

    case 'flat':
      return [
        {
          id: 'flat-front',
          name: 'Soft Front Wash',
          type: 'directional',
          enabled: true,
          color: '#ffffff',
          kelvin: 5600,
          useKelvin: false,
          intensity: 1.4,
          position: [0.5, 2.0, 4.0],
          target: [0, 1, 0],
          castShadow: false,
          shadowRadius: 4,
          angle: 45,
          penumbra: 0.8,
          width: 4,
          height: 3,
        },
        {
          id: 'flat-back',
          name: 'Soft Back Wash',
          type: 'directional',
          enabled: true,
          color: '#eef2f9',
          kelvin: 6000,
          useKelvin: false,
          intensity: 1.0,
          position: [-0.5, 2.0, -4.0],
          target: [0, 1, 0],
          castShadow: false,
          shadowRadius: 4,
          angle: 45,
          penumbra: 0.8,
          width: 4,
          height: 3,
        },
      ];

    case 'sunset':
      return [
        {
          id: 'sun-low',
          name: 'Golden Sunset Key',
          type: 'directional',
          enabled: true,
          color: '#ff964f',
          kelvin: 2600,
          useKelvin: true,
          intensity: 2.6,
          position: [4.5, 1.1, 2.2],
          target: [0, 1, 0],
          castShadow: true,
          shadowRadius: 3.5,
          angle: 45,
          penumbra: 0.5,
          width: 2,
          height: 2,
        },
        {
          id: 'twilight-fill',
          name: 'Dusk Sky Fill',
          type: 'directional',
          enabled: true,
          color: '#5a70b8',
          kelvin: 9500,
          useKelvin: false,
          intensity: 0.85,
          position: [-3.0, 2.5, -1.5],
          target: [0, 1, 0],
          castShadow: false,
          shadowRadius: 3,
          angle: 45,
          penumbra: 0.5,
          width: 2,
          height: 2,
        },
      ];

    case 'moonlight':
      return [
        {
          id: 'moon-key',
          name: 'Moonlight Key',
          type: 'directional',
          enabled: true,
          color: '#9dbdff',
          kelvin: 9200,
          useKelvin: true,
          intensity: 1.9,
          position: [-2.8, 3.8, 1.8],
          target: [0, 1, 0],
          castShadow: true,
          shadowRadius: 3,
          angle: 45,
          penumbra: 0.5,
          width: 2,
          height: 2,
        },
        {
          id: 'moon-rim',
          name: 'Silver Rim',
          type: 'directional',
          enabled: true,
          color: '#cfe0ff',
          kelvin: 8000,
          useKelvin: false,
          intensity: 0.9,
          position: [2.2, 2.2, -2.5],
          target: [0, 1, 0],
          castShadow: false,
          shadowRadius: 2,
          angle: 45,
          penumbra: 0.5,
          width: 2,
          height: 2,
        },
      ];

    case 'neon':
      return [
        {
          id: 'neon-cyan',
          name: 'Cyan Key',
          type: 'rect',
          enabled: true,
          color: '#22d3ee',
          kelvin: 6500,
          useKelvin: false,
          intensity: 6.5,
          position: [2.2, 1.6, 1.6],
          target: [0, 1.0, 0],
          castShadow: false,
          shadowRadius: 3,
          angle: 45,
          penumbra: 0.5,
          width: 1.6,
          height: 2.2,
        },
        {
          id: 'neon-magenta',
          name: 'Coral-Magenta Rim',
          type: 'rect',
          enabled: true,
          color: '#fb7185',
          kelvin: 6500,
          useKelvin: false,
          intensity: 6.5,
          position: [-2.2, 1.6, -1.4],
          target: [0, 1.0, 0],
          castShadow: false,
          shadowRadius: 3,
          angle: 45,
          penumbra: 0.5,
          width: 1.6,
          height: 2.2,
        },
        {
          id: 'neon-shadow',
          name: 'Neutral Key Shadow',
          type: 'directional',
          enabled: true,
          color: '#ffffff',
          kelvin: 5600,
          useKelvin: false,
          intensity: 0.45,
          position: [1.5, 3.0, 2.0],
          target: [0, 1, 0],
          castShadow: true,
          shadowRadius: 4,
          angle: 45,
          penumbra: 0.5,
          width: 2,
          height: 2,
        },
      ];

    case 'studio3':
    default:
      return [
        {
          id: 'key',
          name: 'Key Light',
          type: 'directional',
          enabled: true,
          color: '#fff4e6',
          kelvin: 5000,
          useKelvin: true,
          intensity: 2.1,
          position: [2.8, 3.4, 2.6],
          target: [0, 0.95, 0],
          castShadow: true,
          shadowRadius: 3.5,
          angle: 45,
          penumbra: 0.5,
          width: 2,
          height: 2,
        },
        {
          id: 'fill',
          name: 'Fill Light',
          type: 'directional',
          enabled: true,
          color: '#b7cff5',
          kelvin: 7500,
          useKelvin: true,
          intensity: 0.85,
          position: [-3.2, 1.9, 2.2],
          target: [0, 0.95, 0],
          castShadow: false,
          shadowRadius: 3,
          angle: 45,
          penumbra: 0.5,
          width: 2,
          height: 2,
        },
        {
          id: 'rim',
          name: 'Rim Light',
          type: 'directional',
          enabled: true,
          color: '#eef4ff',
          kelvin: 6500,
          useKelvin: true,
          intensity: 1.45,
          position: [-1.4, 2.6, -3.2],
          target: [0, 1.1, 0],
          castShadow: false,
          shadowRadius: 3,
          angle: 45,
          penumbra: 0.5,
          width: 2,
          height: 2,
        },
      ];
  }
}

/**
 * Generates a procedural studio gradient environment texture via PMREMGenerator
 * (no external HDRI assets needed). Supports custom intensity & Y-axis rotation via envMap.
 */
export function buildProceduralStudioEnvironment(
  renderer: THREE.WebGLRenderer
): THREE.Texture {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#1a1f2b');

  // Gradient dome sky/studio box
  const domeGeo = new THREE.SphereGeometry(20, 24, 16);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: `
      varying vec3 vPos;
      void main() {
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vPos;
      void main() {
        float h = normalize(vPos).y * 0.5 + 0.5;
        vec3 bottom = vec3(0.08, 0.09, 0.12);
        vec3 mid = vec3(0.24, 0.27, 0.34);
        vec3 top = vec3(0.58, 0.64, 0.76);
        vec3 col = mix(bottom, mid, smoothstep(0.0, 0.48, h));
        col = mix(col, top, smoothstep(0.48, 1.0, h));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  // Softbox studio reflection panels
  const panel1 = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 5),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.3, 2.1), side: THREE.DoubleSide })
  );
  panel1.position.set(6, 5, 5);
  panel1.lookAt(0, 0, 0);
  envScene.add(panel1);

  const panel2 = new THREE.Mesh(
    new THREE.PlaneGeometry(7, 4),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.1, 1.35, 1.8), side: THREE.DoubleSide })
  );
  panel2.position.set(-7, 3, 4);
  panel2.lookAt(0, 0, 0);
  envScene.add(panel2);

  const panel3 = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 3),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.8, 1.9, 2.2), side: THREE.DoubleSide })
  );
  panel3.position.set(0, 6, -7);
  panel3.lookAt(0, 0, 0);
  envScene.add(panel3);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rt = pmrem.fromScene(envScene, 0.04);

  domeGeo.dispose();
  domeMat.dispose();
  panel1.geometry.dispose();
  (panel1.material as THREE.Material).dispose();
  panel2.geometry.dispose();
  (panel2.material as THREE.Material).dispose();
  panel3.geometry.dispose();
  (panel3.material as THREE.Material).dispose();
  pmrem.dispose();

  return rt.texture;
}
