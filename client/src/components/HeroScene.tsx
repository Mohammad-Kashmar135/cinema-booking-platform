import { useEffect, useRef } from 'react';

/**
 * A small, tasteful Three.js backdrop for the homepage hero: soft particles drifting upward,
 * like dust caught in a projector beam. Colors follow the active theme (re-read on toggle);
 * the animation renders a single static frame under prefers-reduced-motion, pauses while the
 * tab is hidden, and disposes every GPU resource on unmount. `three` is imported dynamically
 * so it never weighs down the main bundle.
 */
export default function HeroScene({ className }: { className?: string }) {
  const mount = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = mount.current;
    if (!el || el.clientWidth === 0 || el.clientHeight === 0) return undefined;

    // Respect accessibility and bandwidth preferences before downloading the sizeable Three.js chunk.
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (reduced || connection?.saveData) return undefined;

    let disposed = false;
    let cleanup = () => {};
    let timeoutId: number | undefined;
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };

    const start = () => void (async () => {
      const THREE = await import('three');
      if (disposed || !el) return;

      const width = el.clientWidth;
      const height = el.clientHeight;

      const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      el.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 100);
      camera.position.z = 12;

      const COUNT = 130;
      const positions = new Float32Array(COUNT * 3);
      const colors = new Float32Array(COUNT * 3);
      const speeds = new Float32Array(COUNT);
      const isGlow = new Uint8Array(COUNT);
      for (let i = 0; i < COUNT; i++) {
        positions[i * 3] = (Math.random() - 0.5) * 17;
        positions[i * 3 + 1] = (Math.random() - 0.5) * 10;
        positions[i * 3 + 2] = (Math.random() - 0.5) * 8;
        speeds[i] = 0.15 + Math.random() * 0.35;
        isGlow[i] = Math.random() > 0.62 ? 1 : 0;
      }

      const readThemeColors = () => {
        const s = getComputedStyle(document.documentElement);
        const accent = new THREE.Color(s.getPropertyValue('--canvas-accent').trim() || '#c0392b');
        const glow = new THREE.Color(s.getPropertyValue('--canvas-glow').trim() || '#f4b740');
        return { accent, glow };
      };
      const paintColors = () => {
        const { accent, glow } = readThemeColors();
        for (let i = 0; i < COUNT; i++) {
          const c = isGlow[i] ? glow : accent;
          colors[i * 3] = c.r;
          colors[i * 3 + 1] = c.g;
          colors[i * 3 + 2] = c.b;
        }
        const attr = geometry.attributes.color as InstanceType<typeof THREE.BufferAttribute>;
        attr.needsUpdate = true;
      };

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      paintColors();
      const material = new THREE.PointsMaterial({
        size: 0.1,
        vertexColors: true,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const points = new THREE.Points(geometry, material);
      scene.add(points);
      renderer.render(scene, camera);

      let raf = 0;
      let last = performance.now();
      const animate = (now: number) => {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        const pos = geometry.attributes.position as InstanceType<typeof THREE.BufferAttribute>;
        for (let i = 0; i < COUNT; i++) {
          let y = pos.getY(i) + speeds[i] * dt;
          if (y > 5) y -= 10;
          pos.setY(i, y);
        }
        pos.needsUpdate = true;
        points.rotation.y += 0.012 * dt;
        renderer.render(scene, camera);
        raf = requestAnimationFrame(animate);
      };
      raf = requestAnimationFrame(animate);

      const onVisibility = () => {
        if (document.hidden) cancelAnimationFrame(raf);
        else {
          last = performance.now();
          raf = requestAnimationFrame(animate);
        }
      };
      document.addEventListener('visibilitychange', onVisibility);

      // The theme toggle flips data-theme on <html>; re-read the CSS custom properties when it changes.
      const themeObserver = new MutationObserver(() => {
        paintColors();
        renderer.render(scene, camera);
      });
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

      const onResize = () => {
        if (!el) return;
        const w = el.clientWidth;
        const h = el.clientHeight;
        if (!w || !h) return;
        renderer.setSize(w, h);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
      };
      window.addEventListener('resize', onResize);

      cleanup = () => {
        cancelAnimationFrame(raf);
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('resize', onResize);
        themeObserver.disconnect();
        geometry.dispose();
        material.dispose();
        renderer.dispose();
        el.removeChild(renderer.domElement);
      };
    })();

    const idleId = idleWindow.requestIdleCallback?.(start, { timeout: 1_500 });
    if (idleId === undefined) timeoutId = window.setTimeout(start, 200);

    return () => {
      disposed = true;
      if (idleId !== undefined) idleWindow.cancelIdleCallback?.(idleId);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      cleanup();
    };
  }, []);

  return <div ref={mount} className={className} aria-hidden="true" />;
}
