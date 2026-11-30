"use client";
import { useEffect, useRef } from "react";

/**
 * 3D VRM avatar with audio-driven lip sync.
 * - Loads /models/avatar.vrm (VRM sample avatar)
 * - AnalyserNode splits the spectrum into low/mid/high bands which map to
 *   VRM viseme presets (aa / ih / ou); amplitude drives mouth openness.
 * - Idle blink + subtle breathing/head sway when not speaking.
 */
export function AvatarStage({
  src,
  playing,
  onEnded,
}: {
  src: string | null;
  playing: boolean;
  onEnded?: () => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const apiRef = useRef<{
    setPlaying: (p: boolean) => void;
    setSource: (url: string | null) => void;
    stop: () => void;
  } | null>(null);
  const endedRef = useRef(onEnded);
  endedRef.current = onEnded;

  // Three.js scene lifecycle (runs once)
  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | null = null;

    void (async () => {
      const THREE = await import("three");
      const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
      const { VRMLoaderPlugin } = await import("@pixiv/three-vrm");
      const mount = mountRef.current;
      if (!mount || disposed) return;

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      mount.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);

      scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 1.1));
      const key = new THREE.DirectionalLight(0xffffff, 1.6);
      key.position.set(1, 2, 2);
      scene.add(key);
      const rim = new THREE.DirectionalLight(0x8ab4ff, 0.7);
      rim.position.set(-2, 1.5, -1);
      scene.add(rim);

      const loader = new GLTFLoader();
      loader.register((parser) => new VRMLoaderPlugin(parser));
      const gltf = await loader.loadAsync("/models/avatar.vrm");
      if (disposed) return;
      const vrm = gltf.userData.vrm;
      if (!vrm) return;
      scene.add(vrm.scene);

      // frame head + shoulders
      const box = new THREE.Box3().setFromObject(vrm.scene);
      const size = box.getSize(new THREE.Vector3());
      const headH = Math.min(size.y * 0.28, 0.5);
      const dist = headH * 2.6;
      const center = box.getCenter(new THREE.Vector3());
      camera.position.set(center.x, box.max.y - headH * 0.9, center.z + dist);
      camera.lookAt(center.x, box.max.y - headH * 1.05, center.z);

      /* ---------- audio ---------- */
      const audio = new Audio();
      audio.crossOrigin = "anonymous";
      audioRef.current = audio;
      const actx = new AudioContext();
      const source = actx.createMediaElementSource(audio);
      const analyser = actx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.75;
      source.connect(analyser);
      analyser.connect(actx.destination);

      const freq = new Uint8Array(analyser.frequencyBinCount);
      const visemes = ["aa", "ih", "ou", "ee", "oh"] as const;
      const avg = (arr: Uint8Array, a: number, b: number) => {
        let s = 0;
        for (let i = a; i <= Math.min(b, arr.length - 1); i++) s += arr[i] ?? 0;
        return s / (b - a + 1);
      };
      let mouth = 0;
      let blinkAt = 2 + Math.random() * 3;
      let blinkT = -1;
      let srcObjectUrl: string | null = null;

      const setExpr = (name: string, v: number) => {
        vrm.expressionManager?.setValue(name, Math.max(0, Math.min(1, v)));
      };

      const clock = new THREE.Clock();
      let raf = 0;
      const tick = () => {
        raf = requestAnimationFrame(tick);
        const dt = Math.min(clock.getDelta(), 0.05);
        const t = clock.elapsedTime;

        // lip sync from spectrum bands
        let target = 0;
        let active = "";
        if (audioRef.current?.src && !audio.paused && !audio.ended) {
          analyser.getByteFrequencyData(freq);
          // bin width ≈ sampleRate/2/fftSize; speech bands approx:
          const low = avg(freq, 5, 22);    // ~60-260 Hz  -> open vowels
          const mid = avg(freq, 23, 90);  // ~270-1050 Hz
          const high = avg(freq, 91, 320); // >1 kHz -> fricatives
          const total = low + mid + high;
          target = Math.min(1, total / 220);
          if (target > 0.08) {
            active = low >= mid && low >= high ? "aa" : mid >= high ? "ih" : "ou";
            if (high > mid * 1.6 && high > low * 1.6) active = "ee";
          }
        }
        mouth += (target - mouth) * Math.min(1, dt * 18);
        for (const v of visemes) setExpr(v, v === active ? mouth * 0.95 : 0);

        // idle motion
        vrm.scene.rotation.y = Math.sin(t * 0.6) * 0.04 + mouth * 0.03;
        vrm.scene.rotation.x = Math.sin(t * 0.9) * 0.015 + mouth * 0.02;
        const breath = 1 + Math.sin(t * 1.4) * 0.004;
        vrm.scene.scale.set(1, breath, 1);

        // blink
        blinkAt -= dt;
        if (blinkT < 0 && blinkAt <= 0) blinkT = 0;
        if (blinkT >= 0) {
          blinkT += dt;
          const p = blinkT / 0.22;
          setExpr("blink", p < 0.5 ? p * 2 : Math.max(0, 2 - p * 2));
          if (p >= 1) { blinkT = -1; blinkAt = 2 + Math.random() * 4; }
        }

        vrm.update(dt);
        renderer.render(scene, camera);
      };
      tick();

      const onAudioEnd = () => endedRef.current?.();
      audio.addEventListener("ended", onAudioEnd);

      const api = {
        setPlaying(p: boolean) {
          if (p) {
            void actx.resume();
            void audio.play().catch(() => {});
          } else {
            audio.pause();
          }
        },
        async setSource(url: string | null) {
          if (srcObjectUrl) URL.revokeObjectURL(srcObjectUrl);
          srcObjectUrl = null;
          audio.pause();
          if (!url) { audio.removeAttribute("src"); audio.load(); return; }
          // fetch as blob so WebAudio doesn't hit CORS on the API host
          const res = await fetch(url, { credentials: "include" });
          if (!res.ok) return;
          const blob = await res.blob();
          srcObjectUrl = URL.createObjectURL(blob);
          audio.src = srcObjectUrl;
          audio.load();
        },
        stop() {
          audio.pause();
          audio.currentTime = 0;
        },
      };
      apiRef.current = api;

      const resize = () => {
        const w = mount.clientWidth;
        const h = mount.clientHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(mount);

      cleanup = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        audio.removeEventListener("ended", onAudioEnd);
        audio.pause();
        audioRef.current = null;
        apiRef.current = null;
        if (srcObjectUrl) URL.revokeObjectURL(srcObjectUrl);
        void actx.close();
        renderer.dispose();
        mount.removeChild(renderer.domElement);
      };
    })();

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);

  // react to prop changes
  useEffect(() => {
    void apiRef.current?.setSource(src);
  }, [src]);
  useEffect(() => {
    apiRef.current?.setPlaying(playing);
  }, [playing]);

  return <div ref={mountRef} className="h-full w-full" />;
}
