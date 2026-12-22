import React, { useEffect, useRef } from 'react';
import { jitterMonitor } from '../core/dragSession';

/**
 * Zero-overhead debug canvas displaying per-frame joint position change (mm)
 * and solve time (ms). Updates via RAF directly on the 2D canvas with zero React re-renders.
 */
export const JitterPlotOverlay: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let rafId = 0;
    const render = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          jitterMonitor.drawToCanvas(ctx, canvas.width, canvas.height);
        }
      }
      rafId = requestAnimationFrame(render);
    };
    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <div
      className="absolute bottom-3 left-3 z-30 rounded-md bg-[#111318]/88 border border-white/15 shadow-lg pointer-events-none px-1 py-1"
      aria-label="Joint jitter debug plot"
    >
      <canvas ref={canvasRef} width={280} height={86} className="block" />
    </div>
  );
};
