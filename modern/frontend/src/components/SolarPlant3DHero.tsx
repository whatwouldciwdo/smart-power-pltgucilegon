import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Minus, Plus } from 'lucide-react';
import { fmtNum } from '../api';
import { useLanguage } from '../i18n';
import { AnimatedNumber, useAnimatedValue } from './AnimatedNumber';
import {
  PixelArrowUpRightIcon,
  PixelRotateIcon,
} from './PixelIcons';
import type { Building, MeterWithLive } from '../types';

export interface PlantZoneTelemetry {
  id: 'solar-roof' | 'turbine' | 'workshop-h2' | 'switchyard';
  title: string;
  metricLabel: string;
  metricValue: string;
  powerText: string;
  to: string;
  anchor3d: [number, number, number];
}

interface SolarPlant3DHeroProps {
  meters: MeterWithLive[];
  buildings: Building[];
  isolarPowerKw: number;
  combinedSolarPowerKw: number;
  totalGridPowerKw: number;
  systemFreqHz: number | null;
  efficiencyPct: number;
}

function EfficiencyArcTicks({ pct }: { pct: number }) {
  const totalTicks = 24;
  const activeCount = Math.round((Math.min(Math.max(pct, 0), 100) / 100) * totalTicks);
  const cx = 74;
  const cy = 74;
  const rInner = 48;
  const rOuter = 60;

  return (
    <svg viewBox="0 0 148 92" className="w-full h-auto" aria-hidden="true">
      {Array.from({ length: totalTicks }).map((_, i) => {
        const angleDeg = 180 + (i / (totalTicks - 1)) * 180;
        const rad = (angleDeg * Math.PI) / 180;
        const x1 = cx + rInner * Math.cos(rad);
        const y1 = cy + rInner * Math.sin(rad);
        const x2 = cx + rOuter * Math.cos(rad);
        const y2 = cy + rOuter * Math.sin(rad);
        const isActive = i < activeCount;
        return (
          <line
            key={i}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={isActive ? '#E0E7FF' : 'rgba(255,255,255,0.22)'}
            strokeWidth={isActive ? 2.4 : 1.6}
            strokeLinecap="round"
          />
        );
      })}
    </svg>
  );
}

export function SolarPlant3DHero({
  meters,
  buildings,
  isolarPowerKw,
  combinedSolarPowerKw,
  totalGridPowerKw,
  systemFreqHz,
  efficiencyPct,
}: SolarPlant3DHeroProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [selectedId, setSelectedId] = useState<PlantZoneTelemetry['id']>('solar-roof');
  const [webglReady, setWebglReady] = useState(true);
  const { tx } = useLanguage();
  const animatedEff = useAnimatedValue(efficiencyPct, 1000) ?? 0;

  const controlsApiRef = useRef<{
    zoomIn: () => void;
    zoomOut: () => void;
    resetCamera: () => void;
    focusTarget: (target: [number, number, number]) => void;
  } | null>(null);

  const engBld = buildings.find((b) => b.slug === 'gedung-engineering');
  const wsBld = buildings.find((b) => b.slug === 'gedung-h2-plant');
  const engPlts = meters.find((m) => m.code === 'ENGINEERING');
  const wsPlts = meters.find((m) => m.code === 'WORKSHOP');
  const u1 = meters.find((m) => m.code === 'U1');

  const zones: PlantZoneTelemetry[] = useMemo(
    () => [
      {
        id: 'solar-roof',
        title: 'Rooftop Solar Array',
        powerText: `${fmtNum(combinedSolarPowerKw, 2)} kW`,
        metricLabel: 'iSolarCloud + Lokal',
        metricValue: `${fmtNum(isolarPowerKw, 1)} kW Cloud`,
        to: '/isolarcloud',
        anchor3d: [0.0, 2.5, 0.1],
      },
      {
        id: 'turbine',
        title: '2x HRSG PLTGU',
        powerText: `${fmtNum(u1?.powerKw ?? 0, 2)} kW`,
        metricLabel: tx('Frekuensi Sistem', 'System Frequency'),
        metricValue: `${fmtNum(systemFreqHz, 2)} Hz`,
        to: engBld ? `/buildings/${engBld.slug}` : '/buildings/gedung-engineering',
        anchor3d: [-0.4, 2.2, -1.95],
      },
      {
        id: 'workshop-h2',
        title: 'Gedung H2 & Eng PLTS',
        powerText: `${fmtNum((engPlts?.powerKw ?? 0) + (wsPlts?.powerKw ?? 0), 2)} kW`,
        metricLabel: 'Kapasitas Unit',
        metricValue: `${fmtNum((engPlts?.installedCapacityKwp ?? 0) + (wsPlts?.installedCapacityKwp ?? 0), 1)} kWp`,
        to: wsBld ? `/buildings/${wsBld.slug}` : '/buildings/gedung-workshop',
        anchor3d: [2.9, 1.8, 0.3],
      },
      {
        id: 'switchyard',
        title: 'Switchyard Grid U1/U2',
        powerText: `${fmtNum(totalGridPowerKw, 2)} kW`,
        metricLabel: 'Status Jaringan',
        metricValue: 'Online 20 kV',
        to: '/history',
        anchor3d: [-2.8, 1.2, 2.0],
      },
    ],
    [
      combinedSolarPowerKw,
      isolarPowerKw,
      u1?.powerKw,
      systemFreqHz,
      engBld,
      engPlts?.powerKw,
      engPlts?.installedCapacityKwp,
      wsPlts?.powerKw,
      wsPlts?.installedCapacityKwp,
      wsBld,
      totalGridPowerKw,
    ]
  );

  const zonesRef = useRef(zones);
  zonesRef.current = zones;
  const activeZone = zones.find((z) => z.id === selectedId) ?? zones[0];

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglReady(false);
      return;
    }

    const width = container.clientWidth || 560;
    const height = container.clientHeight || 390;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.cursor = 'grab';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 100);
    const defaultPos = new THREE.Vector3(8.8, 5.8, 9.6);
    const defaultTarget = new THREE.Vector3(0.05, 1.05, -0.25);
    camera.position.copy(defaultPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(defaultTarget);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.minPolarAngle = 0.42;
    controls.maxPolarAngle = Math.PI / 2 - 0.12;
    controls.autoRotate = false;

    let desiredTarget: THREE.Vector3 | null = null;
    const scaleDistance = (factor: number) => {
      const offset = camera.position.clone().sub(controls.target);
      const nextLen = THREE.MathUtils.clamp(offset.length() * factor, 6.2, 16.5);
      offset.setLength(nextLen);
      camera.position.copy(controls.target).add(offset);
    };

    controlsApiRef.current = {
      zoomIn: () => scaleDistance(0.84),
      zoomOut: () => scaleDistance(1.18),
      resetCamera: () => {
        camera.position.copy(defaultPos);
        desiredTarget = defaultTarget.clone();
      },
      focusTarget: (t: [number, number, number]) => {
        desiredTarget = new THREE.Vector3(t[0] * 0.42, Math.max(0.8, t[1] * 0.42), t[2] * 0.42);
      },
    };

    // Midnight Cobalt Studio Lighting (matching Solentra Hero)
    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 1.05);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xe0e7ff, 2.0);
    keyLight.position.set(8, 13, 9);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    scene.add(keyLight);

    const rimCobalt = new THREE.PointLight(0x4f46e5, 8, 22);
    rimCobalt.position.set(-5, 3, 5);
    scene.add(rimCobalt);

    const rimCyan = new THREE.PointLight(0x38bdf8, 5, 18);
    rimCyan.position.set(6, 4, -5);
    scene.add(rimCyan);

    // Materials
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x0d1b3e,
      roughness: 0.45,
      metalness: 0.35,
    });
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xdbeafe,
      roughness: 0.38,
      metalness: 0.22,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.42,
      metalness: 0.55,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.26,
      metalness: 0.82,
    });
    const pvMat = new THREE.MeshPhysicalMaterial({
      color: 0x1d4ed8,
      emissive: 0x1e3a8a,
      emissiveIntensity: 0.55,
      roughness: 0.12,
      metalness: 0.38,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    });
    const glowEdgeMat = new THREE.MeshStandardMaterial({
      color: 0x60a5fa,
      emissive: 0x3b82f6,
      emissiveIntensity: 1.6,
      roughness: 0.2,
    });
    const windowGlowMat = new THREE.MeshStandardMaterial({
      color: 0x93c5fd,
      emissive: 0x60a5fa,
      emissiveIntensity: 1.1,
      roughness: 0.2,
    });

    const plantRoot = new THREE.Group();
    scene.add(plantRoot);

    const clickable: Array<{ mesh: THREE.Object3D; zoneId: PlantZoneTelemetry['id'] }> = [];
    const registerClick = (mesh: THREE.Object3D, zoneId: PlantZoneTelemetry['id']) => {
      mesh.userData.zoneId = zoneId;
      clickable.push({ mesh, zoneId });
    };

    // Floating Luminous Base Platform
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(9.0, 0.24, 6.6), plinthMat);
    plinth.position.set(0.1, -0.12, -0.15);
    plinth.receiveShadow = true;
    plantRoot.add(plinth);

    const neonRim = new THREE.Mesh(new THREE.BoxGeometry(9.1, 0.06, 6.7), glowEdgeMat);
    neonRim.position.set(0.1, -0.24, -0.15);
    plantRoot.add(neonRim);

    // 1. MAIN TURBINE HALL & LUMINOUS SOLAR ROOF
    const hallBody = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.85, 2.65), wallMat);
    hallBody.position.set(-0.35, 0.92, 0.55);
    hallBody.castShadow = true;
    hallBody.receiveShadow = true;
    plantRoot.add(hallBody);
    registerClick(hallBody, 'turbine');

    for (let i = -1.4; i <= 1.4; i += 0.7) {
      const pane = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.8, 0.08), windowGlowMat);
      pane.position.set(i - 0.35, 0.98, 1.9);
      plantRoot.add(pane);
    }

    const roofDeck = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.14, 3.0), trimMat);
    roofDeck.position.set(-0.35, 2.12, 0.55);
    roofDeck.rotation.x = 0.2;
    roofDeck.castShadow = true;
    plantRoot.add(roofDeck);
    registerClick(roofDeck, 'solar-roof');

    const solarGroup = new THREE.Group();
    solarGroup.position.set(-0.35, 2.24, 0.55);
    solarGroup.rotation.x = 0.2;
    plantRoot.add(solarGroup);

    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 4; col++) {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.04, 1.18), steelMat);
        frame.position.set(-1.5 + col * 1.0, 0.03, -0.62 + row * 1.24);
        solarGroup.add(frame);

        const pv = new THREE.Mesh(new THREE.BoxGeometry(0.89, 0.055, 1.12), pvMat);
        pv.position.copy(frame.position);
        pv.position.y += 0.01;
        solarGroup.add(pv);
        registerClick(pv, 'solar-roof');
      }
    }

    // 2. TWIN HRSG UNITS (PLTGU CILEGON: HRSG #1 & HRSG #2)
    const hrsgUnitX = [-1.65, 0.85];
    hrsgUnitX.forEach((hx) => {
      const unitGroup = new THREE.Group();
      unitGroup.position.set(hx, 0, -1.95);
      plantRoot.add(unitGroup);

      // Vertical HRSG boiler casing
      const casing = new THREE.Mesh(new THREE.BoxGeometry(1.55, 2.15, 1.45), trimMat);
      casing.position.set(0, 1.08, 0);
      casing.castShadow = true;
      casing.receiveShadow = true;
      unitGroup.add(casing);
      registerClick(casing, 'turbine');

      // Metallic vertical structural ribs along HRSG casing
      [-0.58, 0, 0.58].forEach((rx) => {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.18, 1.5), steelMat);
        rib.position.set(rx, 1.09, 0);
        unitGroup.add(rib);
      });

      // Gas turbine exhaust transition duct (connects Turbine Hall -> HRSG intake)
      const duct = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.78, 1.05), steelMat);
      duct.position.set(0, 0.75, 1.12);
      duct.castShadow = true;
      unitGroup.add(duct);
      registerClick(duct, 'turbine');

      // Horizontal High-Pressure Steam Drum mounted atop the HRSG casing
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 1.28, 20), wallMat);
      drum.rotation.z = Math.PI / 2;
      drum.position.set(0, 2.38, 0.34);
      drum.castShadow = true;
      unitGroup.add(drum);
      registerClick(drum, 'turbine');

      // Luminous telemetry accent bar on HRSG casing
      const strip = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.06, 0.08), glowEdgeMat);
      strip.position.set(0, 1.85, 0.74);
      unitGroup.add(strip);

      // Dedicated Tall Exhaust Stack per HRSG unit
      const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.31, 2.35, 24), steelMat);
      stack.position.set(0, 3.25, -0.32);
      stack.castShadow = true;
      unitGroup.add(stack);
      registerClick(stack, 'turbine');

      const stackCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.4, 0.32, 24), trimMat);
      stackCollar.position.set(0, 2.25, -0.32);
      unitGroup.add(stackCollar);

      const beaconRing = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.11, 24), glowEdgeMat);
      beaconRing.position.set(0, 4.15, -0.32);
      unitGroup.add(beaconRing);
    });

    // Overhead steam header manifold linking HRSG #1 and HRSG #2
    const steamHeader = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 2.75, 16), steelMat);
    steamHeader.rotation.z = Math.PI / 2;
    steamHeader.position.set(-0.4, 1.55, -1.05);
    plantRoot.add(steamHeader);

    // 3. WORKSHOP H2 & SOLAR ANNEX
    const wsBody = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.3, 2.45), wallMat);
    wsBody.position.set(3.0, 0.65, 0.4);
    wsBody.castShadow = true;
    plantRoot.add(wsBody);
    registerClick(wsBody, 'workshop-h2');

    const wsRoof = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.12, 2.65), trimMat);
    wsRoof.position.set(3.0, 1.42, 0.4);
    wsRoof.rotation.x = 0.18;
    plantRoot.add(wsRoof);

    for (let col = 0; col < 2; col++) {
      for (let row = 0; row < 2; row++) {
        const pv = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.05, 1.02), pvMat);
        pv.position.set(2.45 + col * 1.1, 1.52 - row * 0.18, -0.15 + row * 1.08);
        pv.rotation.x = 0.18;
        plantRoot.add(pv);
        registerClick(pv, 'workshop-h2');
      }
    }

    // 4. GRID SWITCHYARD & ANIMATED ENERGY FLOW
    [-3.35, -2.4].forEach((tx) => {
      const trafo = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.82, 0.74), trimMat);
      trafo.position.set(tx, 0.45, 2.05);
      trafo.castShadow = true;
      plantRoot.add(trafo);
      registerClick(trafo, 'switchyard');
    });

    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.4, 2.3, 0.85),
      new THREE.Vector3(-0.9, 1.65, 1.55),
      new THREE.Vector3(-2.1, 0.88, 1.8),
      new THREE.Vector3(-2.85, 0.65, 2.05),
    ]);
    const conduit = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 32, 0.032, 8, false),
      glowEdgeMat
    );
    plantRoot.add(conduit);

    const pulseBeads = [0, 0.33, 0.66].map((offset) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 12), glowEdgeMat);
      m.userData.offset = offset;
      plantRoot.add(m);
      return m;
    });

    // Raycaster click handler
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
      renderer.domElement.style.cursor = 'grabbing';
    };
    const onPointerUp = (e: PointerEvent) => {
      renderer.domElement.style.cursor = 'grab';
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const hits = raycaster.intersectObjects(
        clickable.map((c) => c.mesh),
        false
      );
      if (hits.length > 0) {
        const hitZone = hits[0].object.userData.zoneId as PlantZoneTelemetry['id'] | undefined;
        if (hitZone) {
          setSelectedId(hitZone);
          const z = zonesRef.current.find((item) => item.id === hitZone);
          if (z) controlsApiRef.current?.focusTarget(z.anchor3d);
        }
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = entry.contentRect.width;
        const h = entry.contentRect.height;
        if (w > 0 && h > 0) {
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
        }
      }
    });
    ro.observe(container);

    let rafId = 0;
    let isInView = true;
    const clock = new THREE.Clock();

    const animate = () => {
      if (!isInView) {
        rafId = 0;
        return;
      }
      rafId = window.requestAnimationFrame(animate);
      const elapsed = clock.getElapsedTime();
      if (desiredTarget) {
        controls.target.lerp(desiredTarget, 0.08);
        if (controls.target.distanceTo(desiredTarget) < 0.03) desiredTarget = null;
      }
      controls.update();

      pulseBeads.forEach((bead) => {
        const t = reduceMotion ? bead.userData.offset : (elapsed * 0.38 + bead.userData.offset) % 1;
        curve.getPointAt(t, bead.position);
      });

      renderer.render(scene, camera);
    };

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            const visible = entries.some((e) => e.isIntersecting);
            isInView = visible;
            if (visible && !rafId) {
              clock.start();
              animate();
            }
          })
        : null;
    io?.observe(container);
    animate();

    return () => {
      window.cancelAnimationFrame(rafId);
      io?.disconnect();
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div className="sp-solentra-hero-blue relative rounded-[24px] overflow-hidden min-h-[380px] sm:min-h-[410px] text-white select-none flex flex-col justify-between p-5">
      {/* Top-Left Title */}
      <div className="relative z-20 flex items-start justify-between gap-2 pointer-events-none">
        <div>
          <h1 className="text-xl sm:text-[23px] font-normal tracking-tight text-white leading-snug">
            {tx('Modul Pintar PLTS Cilegon', 'PLTS Cilegon Smart Module')}
          </h1>
          <p className="text-xs text-blue-200/80 mt-0.5">
            {tx('PLTGU Cilegon 2x HRSG & PLTS Atap 3D', 'PLTGU Cilegon 2x HRSG & Rooftop Solar 3D')}
          </p>
        </div>

        <button
          type="button"
          onClick={() => controlsApiRef.current?.resetCamera()}
          aria-label={tx('Reset kamera 3D', 'Reset 3D camera')}
          className="pointer-events-auto flex h-9 w-9 items-center justify-center rounded-xl border border-white/20 bg-white/10 backdrop-blur-md text-white hover:bg-white/20"
        >
          <PixelRotateIcon className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Interactive Three.js 3D Canvas Layer */}
      <div className="absolute inset-0 z-10">
        {webglReady ? (
          <div
            ref={containerRef}
            className="w-full h-full"
            aria-label="Model 3D interaktif pembangkit listrik PLTGU Cilegon dan panel surya atap"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-xs text-blue-100/70">
            WebGL 3D tidak tersedia.
          </div>
        )}
      </div>

      {/* Left-Middle Solentra Zoom Controls (+ / -) */}
      <div className="relative z-20 flex items-center justify-between gap-3 my-auto pointer-events-none">
        <div className="pointer-events-auto flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => controlsApiRef.current?.zoomIn()}
            aria-label="Perbesar model 3D"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/20 bg-white/10 backdrop-blur-md text-white hover:bg-white/20"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => controlsApiRef.current?.zoomOut()}
            aria-label="Perkecil model 3D"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/20 bg-white/10 backdrop-blur-md text-white hover:bg-white/20"
          >
            <Minus className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Right-Middle Frosted Glass Efficiency Rate Overlay */}
        <div className="pointer-events-auto w-[166px] sm:w-[184px] rounded-2xl border border-white/20 bg-white/10 backdrop-blur-xl p-3.5 shadow-[0_12px_32px_rgba(0,0,0,0.3)]">
          <div className="text-[11px] font-medium text-blue-100/85">
            {tx('Tingkat Efisiensi', 'Efficiency Rate')}
          </div>
          <div className="relative mt-1">
            <EfficiencyArcTicks pct={animatedEff} />
            <div className="absolute inset-x-0 bottom-1 text-center tabular-num text-2xl font-normal tracking-tight text-white">
              <AnimatedNumber value={efficiencyPct} decimals={1} durationMs={1000} />
              <span className="text-xs ml-0.5 text-blue-200">%</span>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Interactive Unit Switcher & Inspector Bar */}
      <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 pt-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {zones.map((z) => {
            const active = selectedId === z.id;
            return (
              <button
                key={z.id}
                type="button"
                onClick={() => {
                  setSelectedId(z.id);
                  controlsApiRef.current?.focusTarget(z.anchor3d);
                }}
                className={`min-h-[30px] rounded-full px-2.5 text-[11px] font-medium border transition-colors ${
                  active
                    ? 'bg-white text-[#0F172A] border-white font-semibold'
                    : 'bg-white/10 text-blue-100 border-white/15 hover:bg-white/20'
                }`}
              >
                {z.title.split(' ')[0]}
              </button>
            );
          })}
        </div>

        <Link
          to={activeZone.to}
          className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full bg-[#3B38F2] px-3 text-[11px] font-semibold text-white hover:bg-[#4F46E5] shadow-xs"
        >
          <span className="tabular-num">{activeZone.powerText}</span>
          <PixelArrowUpRightIcon className="h-3 w-3" />
        </Link>
      </div>
    </div>
  );
}
