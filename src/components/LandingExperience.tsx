import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { SystemId } from '../engine/types';
import { useTwinStore } from '../store/useTwinStore';
import { IconBody } from './Icons';
import {
  CATALOG_BY_KEY,
  mapEntryToBodyverseSystem,
  type AnatomySex,
} from './twin3d/anatomyMapping';

interface ChapterSpec {
  id: string;
  tag: string;
  title: string;
  body: string;
  highlight: SystemId | 'all';
  metrics: { label: string; value: string }[];
}

const CHAPTERS: ChapterSpec[] = [
  {
    id: 'arrival',
    tag: 'Causal Human Digital Twin',
    title: 'Understand cause and effect inside your body',
    body: 'Trackers hand you isolated numbers. Bodyverse models your physiology as a living state-space system—connecting sleep, movement, nutrition, and stress across days.',
    highlight: 'all',
    metrics: [
      { label: 'Systems modeled', value: '6' },
      { label: 'Anatomical meshes', value: '140+' },
      { label: 'Projection horizon', value: '+90d' },
    ],
  },
  {
    id: 'structure',
    tag: 'Layer 01 · Musculoskeletal Frame',
    title: 'See how posture and load reshape your frame',
    body: 'Scroll deeper to peel back the outer surface. Prolonged sitting, strength work, and daily movement drive skeletal alignment, muscular anabolism, and recovery reserves.',
    highlight: 'skeletal',
    metrics: [
      { label: 'Slow adaptation', value: '7–30d' },
      { label: 'Posture drift', value: 'Live 3D' },
      { label: 'Joint landmarks', value: '12' },
    ],
  },
  {
    id: 'cardio',
    tag: 'Layer 02 · Cardiovascular & Respiratory',
    title: 'Trace heartbeat, HRV, and aerobic strain',
    body: 'Every late night or afternoon coffee leaves a measurable footprint. Watch resting heart rate, vagal tone, and respiratory readiness respond dynamically across multi-day lags.',
    highlight: 'cardiovascular',
    metrics: [
      { label: 'Fast variables', value: '1–3d' },
      { label: 'Pulse sync', value: 'Live BPM' },
      { label: 'Vagal proxy', value: 'HRV ms' },
    ],
  },
  {
    id: 'nervous',
    tag: 'Layer 03 · Nervous & Digestive Memory',
    title: 'One habit change rewrites the next 14 days',
    body: 'Inspect multi-day causal threads into the brain, spinal cord, and gut—then test counterfactual "What-if" scenarios to see tomorrow before you live it.',
    highlight: 'nervous',
    metrics: [
      { label: 'Causal memory', value: '7d debt' },
      { label: 'Counterfactuals', value: '14d sim' },
      { label: 'Storage', value: '100% local' },
    ],
  },
  {
    id: 'enter',
    tag: 'Ready to explore',
    title: 'Step inside your interactive 3D twin',
    body: 'Launch with the 30-day exam-season story or log your own day in 20 seconds. Rotate 360°, click any organ, and scrub from -30d history to +90d Future-You.',
    highlight: 'all',
    metrics: [
      { label: 'Privacy', value: 'Offline PWA' },
      { label: 'Models', value: 'Male & Female' },
      { label: 'Guided tour', value: '90 sec' },
    ],
  },
];

interface KeyframePose {
  t: number;
  camPos: [number, number, number];
  lookAt: [number, number, number];
  rotY: number;
  skinOpacity: number;
}

const KEYFRAMES: KeyframePose[] = [
  { t: 0.0, camPos: [0.32, 1.05, 2.55], lookAt: [-0.28, 0.94, 0], rotY: -0.25, skinOpacity: 0.55 },
  { t: 0.25, camPos: [0.65, 1.12, 2.05], lookAt: [-0.25, 1.02, 0], rotY: 0.55, skinOpacity: 0.22 },
  { t: 0.5, camPos: [0.22, 1.24, 1.32], lookAt: [-0.18, 1.2, 0], rotY: 1.25, skinOpacity: 0.14 },
  { t: 0.75, camPos: [-0.35, 1.34, 1.48], lookAt: [-0.15, 1.26, 0], rotY: 2.15, skinOpacity: 0.16 },
  { t: 1.0, camPos: [0.15, 0.98, 2.45], lookAt: [-0.26, 0.92, 0], rotY: 3.14, skinOpacity: 0.2 },
];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function samplePose(progress: number): KeyframePose {
  const clamped = Math.max(0, Math.min(1, progress));
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i]!;
    const b = KEYFRAMES[i + 1]!;
    if (clamped >= a.t && clamped <= b.t) {
      const localT = (clamped - a.t) / Math.max(0.0001, b.t - a.t);
      const ease = localT * localT * (3 - 2 * localT);
      return {
        t: clamped,
        camPos: [
          lerp(a.camPos[0], b.camPos[0], ease),
          lerp(a.camPos[1], b.camPos[1], ease),
          lerp(a.camPos[2], b.camPos[2], ease),
        ],
        lookAt: [
          lerp(a.lookAt[0], b.lookAt[0], ease),
          lerp(a.lookAt[1], b.lookAt[1], ease),
          lerp(a.lookAt[2], b.lookAt[2], ease),
        ],
        rotY: lerp(a.rotY, b.rotY, ease),
        skinOpacity: lerp(a.skinOpacity, b.skinOpacity, ease),
      };
    }
  }
  return KEYFRAMES[KEYFRAMES.length - 1]!;
}

interface IndexedLandingPart {
  system: SystemId | 'skin';
  naturalColor: string;
  meshes: THREE.Mesh[];
  materials: THREE.MeshStandardMaterial[];
}

interface LandingExperienceProps {
  onEnter?: () => void;
}

export function LandingExperience({ onEnter }: LandingExperienceProps = {}) {
  const completeOnboarding = useTwinStore((s) => s.completeOnboarding);
  const loadSeededDemo = useTwinStore((s) => s.loadSeededDemo);
  const startTour = useTwinStore((s) => s.startTour);

  const scrollRootRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const chapterRefs = useRef<(HTMLElement | null)[]>([]);

  const targetProgressRef = useRef(0);
  const smoothProgressRef = useRef(0);
  const pointerOffsetRef = useRef({ x: 0, y: 0 });
  const portalActiveRef = useRef(false);

  const [activeChapter, setActiveChapter] = useState(0);
  const [sex, setSex] = useState<AnatomySex>('male');
  const [modelReady, setModelReady] = useState(false);
  const [entering, setEntering] = useState(false);

  const activeHighlightRef = useRef<SystemId | 'all'>('all');
  activeHighlightRef.current = CHAPTERS[activeChapter]?.highlight ?? 'all';

  useEffect(() => {
    setEntering(false);
    portalActiveRef.current = false;
  }, []);

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(host.clientWidth || window.innerWidth, host.clientHeight || window.innerHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      38,
      (host.clientWidth || 1280) / (host.clientHeight || 800),
      0.08,
      30,
    );

    const hemi = new THREE.HemisphereLight('#ffffff', '#1e293b', 1.15);
    scene.add(hemi);
    const key = new THREE.DirectionalLight('#ffffff', 1.6);
    key.position.set(2.2, 3.0, 2.4);
    scene.add(key);
    const rimTeal = new THREE.DirectionalLight('#2DD4BF', 1.35);
    rimTeal.position.set(-1.8, 2.0, -2.2);
    scene.add(rimTeal);
    const warmFill = new THREE.DirectionalLight('#F59E0B', 0.45);
    warmFill.position.set(-2.0, 0.8, 1.5);
    scene.add(warmFill);

    // Subtle orbital particle field around the human figure
    const particleCount = 160;
    const pPositions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const radius = 0.55 + Math.random() * 1.1;
      pPositions[i * 3] = Math.cos(angle) * radius;
      pPositions[i * 3 + 1] = 0.1 + Math.random() * 1.85;
      pPositions[i * 3 + 2] = Math.sin(angle) * radius;
    }
    const particleGeom = new THREE.BufferGeometry();
    particleGeom.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
    const particleMat = new THREE.PointsMaterial({
      color: '#5EEAD4',
      size: 0.014,
      transparent: true,
      opacity: 0.48,
    });
    const particles = new THREE.Points(particleGeom, particleMat);
    scene.add(particles);

    const holder = new THREE.Group();
    scene.add(holder);

    const skinMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      uniforms: {
        uColor: { value: new THREE.Color('#647B9E') },
        uRim: { value: new THREE.Color('#5EEAD4') },
        uAlpha: { value: 0.42 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vView = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform vec3 uRim;
        uniform float uAlpha;
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          float f = 1.0 - abs(dot(normalize(vNormal), normalize(vView)));
          float rim = pow(f, 2.0);
          vec3 col = mix(uColor, uRim, rim);
          float light = 0.72 + 0.28 * max(dot(normalize(vNormal), normalize(vec3(0.3, 0.6, 0.8))), 0.0);
          gl_FragColor = vec4(col * light, clamp(0.05 + uAlpha * rim, 0.0, 0.92));
        }
      `,
    });

    const parts: IndexedLandingPart[] = [];
    const heartMeshes: { mesh: THREE.Mesh; baseScale: THREE.Vector3 }[] = [];

    let cancelled = false;
    setModelReady(false);
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(`/models/anatomy-${sex}.glb`, (gltf) => {
      if (cancelled) return;
      const root = gltf.scene;
      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        let owner: THREE.Object3D | null = obj;
        while (owner && !CATALOG_BY_KEY[owner.name]) owner = owner.parent;
        if (!owner) return;

        const entry = CATALOG_BY_KEY[owner.name]!;
        const bvSys = mapEntryToBodyverseSystem(entry);
        if (bvSys === 'skin') {
          obj.material = skinMat;
          obj.renderOrder = 10;
          return;
        }

        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(entry.color),
          roughness: entry.system === 'skeleton' ? 0.65 : 0.42,
          metalness: 0.05,
          transparent: true,
          opacity: 0.85,
        });
        obj.material = mat;
        if (entry.key === 'heart') {
          heartMeshes.push({ mesh: obj, baseScale: obj.scale.clone() });
        }
        parts.push({
          system: bvSys,
          naturalColor: entry.color,
          meshes: [obj],
          materials: [mat],
        });
      });

      holder.add(root);
      setModelReady(true);
    });

    const onResize = () => {
      if (!host) return;
      const w = Math.max(300, host.clientWidth);
      const h = Math.max(300, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    let animId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const animate = (now: number) => {
      animId = requestAnimationFrame(animate);
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      elapsed += dt;

      // Buttery scroll-parallax smoothing
      smoothProgressRef.current += (targetProgressRef.current - smoothProgressRef.current) * 0.08;
      const pose = samplePose(smoothProgressRef.current);

      // Update camera + subtle mouse-parallax offset
      const px = pointerOffsetRef.current.x * 0.14;
      const py = pointerOffsetRef.current.y * 0.08;

      if (portalActiveRef.current) {
        // Dramatic warp glide into the chest during portal transition
        camera.position.lerp(new THREE.Vector3(0, 1.24, 0.42), 0.11);
        camera.lookAt(0, 1.24, 0);
      } else {
        camera.position.set(pose.camPos[0] + px, pose.camPos[1] + py, pose.camPos[2]);
        camera.lookAt(pose.lookAt[0], pose.lookAt[1], pose.lookAt[2]);
      }

      holder.rotation.y = pose.rotY + Math.sin(elapsed * 0.45) * 0.04 + pointerOffsetRef.current.x * 0.12;
      particles.rotation.y = elapsed * 0.04 + smoothProgressRef.current * 0.8;

      if (skinMat.uniforms.uAlpha) {
        skinMat.uniforms.uAlpha.value = pose.skinOpacity;
      }

      // Heartbeat pulse
      const beatPhase = (elapsed % 0.92) / 0.92;
      const pulse =
        1 +
        (Math.exp(-Math.pow((beatPhase - 0.12) / 0.055, 2)) +
          0.6 * Math.exp(-Math.pow((beatPhase - 0.28) / 0.05, 2))) *
          0.08;
      for (const h of heartMeshes) {
        h.mesh.scale.set(
          h.baseScale.x * pulse,
          h.baseScale.y * pulse,
          h.baseScale.z * pulse,
        );
      }

      // Highlight active chapter system
      const targetSys = activeHighlightRef.current;
      for (const p of parts) {
        if (p.system === 'skin') continue;
        const shouldHideMuscle = p.system === 'muscular' && targetSys !== 'muscular';
        for (const m of p.meshes) m.visible = !shouldHideMuscle;
        if (shouldHideMuscle) continue;

        const isHighlighted = targetSys === 'all' || p.system === targetSys;
        for (const mat of p.materials) {
          if (isHighlighted && targetSys !== 'all') {
            mat.color.set('#2DD4BF');
            mat.emissive.set('#2DD4BF');
            mat.emissiveIntensity = 0.35 + Math.sin(elapsed * 3) * 0.12;
            mat.opacity = 0.95;
            mat.depthWrite = true;
          } else {
            mat.color.set(p.naturalColor);
            mat.emissive.set(targetSys === 'all' ? '#0F9D8F' : '#000000');
            mat.emissiveIntensity = targetSys === 'all' ? 0.08 : 0;
            mat.opacity = targetSys === 'all' ? 0.72 : 0.22;
            mat.depthWrite = targetSys === 'all';
          }
        }
      }

      renderer.render(scene, camera);
    };
    animId = requestAnimationFrame(animate);

    return () => {
      cancelled = true;
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', onResize);
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      skinMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, [sex]);

  const handleScroll = () => {
    const el = scrollRootRef.current;
    if (!el) return;
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    const p = el.scrollTop / maxScroll;
    targetProgressRef.current = p;

    const idx = Math.min(CHAPTERS.length - 1, Math.max(0, Math.round(p * (CHAPTERS.length - 1))));
    if (idx !== activeChapter) setActiveChapter(idx);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
    pointerOffsetRef.current = { x: nx, y: -ny };
  };

  const jumpToChapter = (idx: number) => {
    chapterRefs.current[idx]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const triggerCinematicEnter = (withTour = false) => {
    portalActiveRef.current = true;
    setEntering(true);
    window.setTimeout(() => {
      void loadSeededDemo().then(() => {
        if (withTour) startTour();
        window.history.pushState({}, '', '/app');
        onEnter?.();
      });
    }, 520);
  };

  return (
    <>
      <div
        ref={scrollRootRef}
        className={`landing-root${entering ? ' is-entering' : ''}`}
        onScroll={handleScroll}
        onPointerMove={handlePointerMove}
        role="dialog"
        aria-modal="true"
        aria-labelledby="landing-hero-title"
      >
        {/* Fixed minimal top navigation over the 3D scroll experience */}
        <header className="landing-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <div className="brand-mark" aria-hidden="true">
              <IconBody size={18} />
            </div>
            <div>
              <div className="brand-title" style={{ color: '#F2F4F8' }}>
                Bodyverse
              </div>
              <div className="brand-sub" style={{ color: '#9FAAC0' }}>
                Causal Human Digital Twin
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <div className="segmented-toggle" style={{ background: 'rgba(18, 23, 32, 0.8)', borderColor: 'rgba(242,244,248,0.18)' }}>
              <button
                type="button"
                className="seg-btn"
                style={{ color: sex === 'male' ? '#061412' : '#CBD5E1', background: sex === 'male' ? '#2DD4BF' : 'transparent', minHeight: '30px', padding: '0 10px' }}
                aria-pressed={sex === 'male'}
                onClick={() => setSex('male')}
              >
                Male
              </button>
              <button
                type="button"
                className="seg-btn"
                style={{ color: sex === 'female' ? '#061412' : '#CBD5E1', background: sex === 'female' ? '#2DD4BF' : 'transparent', minHeight: '30px', padding: '0 10px' }}
                aria-pressed={sex === 'female'}
                onClick={() => setSex('female')}
              >
                Female
              </button>
            </div>

            <button
              type="button"
              className="landing-ghost-btn"
              onClick={() => {
                void completeOnboarding().then(() => triggerCinematicEnter(false));
              }}
            >
              Skip to twin
            </button>
          </div>
        </header>

        {/* Scroll progress dots on right edge */}
        <nav className="landing-progress-rail" aria-label="Anatomy tour chapters">
          {CHAPTERS.map((ch, idx) => (
            <button
              key={ch.id}
              type="button"
              className={`landing-progress-dot${activeChapter === idx ? ' is-active' : ''}`}
              aria-label={`Jump to ${ch.title}`}
              onClick={() => jumpToChapter(idx)}
            />
          ))}
        </nav>

        {/* Sticky Full-Viewport 3D Human Anatomy Canvas */}
        <div className="landing-stage-sticky">
          <div ref={canvasHostRef} style={{ width: '100%', height: '100%' }} />
          {!modelReady ? (
            <div
              style={{
                position: 'absolute',
                bottom: '1.5rem',
                right: '1.75rem',
                fontSize: '0.78rem',
                color: '#9FAAC0',
              }}
            >
              Preparing 3D anatomy…
            </div>
          ) : null}
        </div>

        {/* Scroll-Parallax Narrative Chapters */}
        <div className="landing-chapters">
          {CHAPTERS.map((ch, idx) => (
            <section
              key={ch.id}
              ref={(el) => {
                chapterRefs.current[idx] = el;
              }}
              className="landing-chapter"
            >
              <article className={`landing-chapter-card${activeChapter === idx ? ' is-active' : ''}`}>
                <div style={{ fontSize: '0.76rem', fontWeight: 600, color: '#5EEAD4' }}>
                  {ch.tag}
                </div>
                <h1
                  id={idx === 0 ? 'landing-hero-title' : undefined}
                  style={{ fontSize: idx === 0 ? '1.85rem' : '1.55rem', fontWeight: 700, lineHeight: 1.15 }}
                >
                  {ch.title}
                </h1>
                <p style={{ fontSize: '0.95rem', color: '#B4BFD4', lineHeight: 1.55 }}>
                  {ch.body}
                </p>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                    gap: '0.6rem',
                    paddingTop: '0.4rem',
                    borderTop: '1px solid rgba(242, 244, 248, 0.1)',
                  }}
                >
                  {ch.metrics.map((m) => (
                    <div key={m.label}>
                      <div style={{ fontSize: '0.7rem', color: '#8A96AD' }}>{m.label}</div>
                      <div className="numeral" style={{ fontSize: '1.05rem', fontWeight: 700, color: '#F2F4F8' }}>
                        {m.value}
                      </div>
                    </div>
                  ))}
                </div>

                {idx === 0 ? (
                  <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', paddingTop: '0.25rem' }}>
                    <button
                      type="button"
                      className="landing-cta-glow"
                      onClick={() => triggerCinematicEnter(false)}
                    >
                      Enter Digital Twin
                    </button>
                    <button
                      type="button"
                      className="landing-ghost-btn"
                      onClick={() => jumpToChapter(1)}
                    >
                      Scroll anatomy tour ↓
                    </button>
                  </div>
                ) : null}

                {idx === CHAPTERS.length - 1 ? (
                  <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', paddingTop: '0.25rem' }}>
                    <button
                      type="button"
                      className="landing-cta-glow"
                      onClick={() => triggerCinematicEnter(false)}
                    >
                      Enter 3D Twin Workspace
                    </button>
                    <button
                      type="button"
                      className="landing-ghost-btn"
                      onClick={() => triggerCinematicEnter(true)}
                    >
                      Enter + 90s Tour
                    </button>
                  </div>
                ) : null}
              </article>
            </section>
          ))}
        </div>
      </div>

      {/* Luminous Portal Wipe overlay during entry transition */}
      <div className={`landing-portal-wipe${entering ? ' is-active' : ''}`} aria-hidden="true" />
    </>
  );
}
