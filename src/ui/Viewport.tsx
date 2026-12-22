import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, Upload } from 'lucide-react';
import { furnitureController } from '../core/furnitureController';
import { studioController } from '../core/studioController';
import { useSettingsStore } from '../store/useSettingsStore';
import { useStudioStore } from '../store/useStudioStore';
import { AutoposeQuickBar } from './contextControls/AutoposeQuickBar';
import { ContextToolbar } from './contextControls/ContextToolbar';
import { JitterPlotOverlay } from './JitterPlotOverlay';
import { ViewportTopBar } from './ViewportTopBar';

function parseAspectRatio(
  preset: string,
  customW: number,
  customH: number
): number | null {
  switch (preset) {
    case '1:1':
      return 1;
    case '4:5':
      return 4 / 5;
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
    case '2:3':
      return 2 / 3;
    case 'custom':
      return Math.max(customW, 1) / Math.max(customH, 1);
    default:
      return null;
  }
}

export const Viewport: React.FC = () => {
  const mountRef = useRef<HTMLDivElement>(null);
  const viewportBoxRef = useRef<HTMLDivElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [boxSize, setBoxSize] = useState({ w: 1000, h: 700 });

  const {
    camera,
    referenceImage,
    loadingMessage,
    errorMessage,
    zenMode,
    characters,
    activeCharacterId,
    setErrorMessage,
    updateReferenceImage,
  } = useStudioStore();
  const posingMode = useSettingsStore((s) => s.posingMode);
  const showJitterPlot = useSettingsStore((s) => s.showJitterPlot);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    studioController.mountViewport(el);

    const handleLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const handleRestored = () => {
      setContextLost(false);
      studioController.sceneManager?.requestRender();
    };

    const canvas = el.querySelector('canvas');
    canvas?.addEventListener('webglcontextlost', handleLost);
    canvas?.addEventListener('webglcontextrestored', handleRestored);

    return () => {
      canvas?.removeEventListener('webglcontextlost', handleLost);
      canvas?.removeEventListener('webglcontextrestored', handleRestored);
      studioController.unmountViewport();
    };
  }, []);

  useEffect(() => {
    const el = viewportBoxRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setBoxSize({
          w: Math.max(entry.contentRect.width, 1),
          h: Math.max(entry.contentRect.height, 1),
        });
      }
      studioController.sceneManager?.onResize();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isFurnitureDragEvent = (e: React.DragEvent): boolean =>
    e.dataTransfer.types.includes('application/x-figurestudio-furniture') ||
    Boolean(furnitureController.getDraggingAssetId());

  const handleDragOver = (e: React.DragEvent) => {
    if (isFurnitureDragEvent(e)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (isDragOver) setIsDragOver(false);
      const dragId = furnitureController.getDraggingAssetId();
      const asset = dragId ? furnitureController.getAssetById(dragId) : undefined;
      if (asset) {
        void furnitureController.beginDropPreview(asset, e.clientX, e.clientY);
      } else {
        furnitureController.updateDropPreview(e.clientX, e.clientY);
      }
      return;
    }
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    const nextTarget = e.relatedTarget as Node | null;
    if (nextTarget && viewportBoxRef.current?.contains(nextTarget)) {
      return;
    }
    setIsDragOver(false);
    furnitureController.cancelDropPreview();
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const droppedAssetId =
      e.dataTransfer.getData('application/x-figurestudio-furniture') ||
      furnitureController.getDraggingAssetId();
    if (droppedAssetId) {
      furnitureController.setDraggingAssetId(null);
      await furnitureController.dropAssetAtScreen(droppedAssetId, e.clientX, e.clientY);
      return;
    }
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await studioController.importModelFile(file);
    }
  };

  // Calculate aspect ratio frame rect inside viewport
  const targetAspect = parseAspectRatio(
    camera.overlays.aspectPreset,
    camera.overlays.customAspectW,
    camera.overlays.customAspectH
  );

  let frameW = boxSize.w;
  let frameH = boxSize.h;
  if (targetAspect !== null) {
    const vpAspect = boxSize.w / boxSize.h;
    if (vpAspect > targetAspect) {
      frameH = boxSize.h * 0.92;
      frameW = frameH * targetAspect;
    } else {
      frameW = boxSize.w * 0.92;
      frameH = frameW / targetAspect;
    }
  }
  const frameX = (boxSize.w - frameW) / 2;
  const frameY = (boxSize.h - frameH) / 2;

  const { ruleOfThirds, goldenRatio, centerCross, safeFrame, horizonLine } =
    camera.overlays;
  const hasAnyOverlay =
    targetAspect !== null ||
    ruleOfThirds ||
    goldenRatio ||
    centerCross ||
    safeFrame ||
    horizonLine;

  const activeChar = characters.find((c) => c.id === activeCharacterId);

  return (
    <div
      ref={viewportBoxRef}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex-1 h-full bg-[#111318] overflow-hidden select-none"
    >
      {/* Reference Image Behind Canvas (On-Screen Mode) */}
      {referenceImage.dataUrl &&
        referenceImage.visible &&
        referenceImage.mode === 'screen' &&
        referenceImage.layer === 'behind' && (
          <img
            src={referenceImage.dataUrl}
            alt="Reference pose overlay"
            className="absolute inset-0 w-full h-full object-contain pointer-events-none z-0"
            style={{
              opacity: referenceImage.opacity,
              transform: `translate(${referenceImage.offsetX}px, ${referenceImage.offsetY}px) scale(${referenceImage.scale})`,
            }}
          />
        )}

      {/* Isolated Three.js Mount Container */}
      <div
        ref={mountRef}
        className="absolute inset-0 w-full h-full z-10"
        style={{ touchAction: 'none' }}
      />

      {/* Reference Image In Front of Canvas (On-Screen Mode) */}
      {referenceImage.dataUrl &&
        referenceImage.visible &&
        referenceImage.mode === 'screen' &&
        referenceImage.layer === 'front' && (
          <img
            src={referenceImage.dataUrl}
            alt="Reference pose overlay"
            className={`absolute inset-0 w-full h-full object-contain z-20 ${
              referenceImage.locked ? 'pointer-events-none' : 'cursor-move'
            }`}
            style={{
              opacity: referenceImage.opacity,
              transform: `translate(${referenceImage.offsetX}px, ${referenceImage.offsetY}px) scale(${referenceImage.scale})`,
            }}
            onPointerDown={(e) => {
              if (referenceImage.locked) return;
              const startX = e.clientX;
              const startY = e.clientY;
              const origX = referenceImage.offsetX;
              const origY = referenceImage.offsetY;
              const onMove = (ev: PointerEvent) => {
                updateReferenceImage({
                  offsetX: origX + (ev.clientX - startX),
                  offsetY: origY + (ev.clientY - startY),
                });
              };
              const onUp = () => {
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
              };
              window.addEventListener('pointermove', onMove);
              window.addEventListener('pointerup', onUp);
            }}
          />
        )}

      {/* Active Render Camera vs Work Camera Frame Indicator */}
      {camera.useRenderCamera && (
        <div className="absolute inset-2 pointer-events-none z-20 rounded-sm border border-dashed border-amber-400/55">
          <div className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-[10px] font-medium tracking-wide uppercase text-amber-200">
            Render Camera View
          </div>
        </div>
      )}

      {/* Composition Overlays & Aspect Ratio Mask */}
      {hasAnyOverlay && (
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none z-20"
          viewBox={`0 0 ${boxSize.w} ${boxSize.h}`}
        >
          {/* Darkened outer mask when aspect frame is active */}
          {targetAspect !== null && (
            <>
              <defs>
                <mask id="aspect-cutout">
                  <rect width={boxSize.w} height={boxSize.h} fill="white" />
                  <rect x={frameX} y={frameY} width={frameW} height={frameH} fill="black" />
                </mask>
              </defs>
              <rect
                width={boxSize.w}
                height={boxSize.h}
                fill="rgba(0,0,0,0.62)"
                mask="url(#aspect-cutout)"
              />
              <rect
                x={frameX}
                y={frameY}
                width={frameW}
                height={frameH}
                fill="none"
                stroke="rgba(245,158,11,0.75)"
                strokeWidth="1.5"
              />
            </>
          )}

          {/* Rule of Thirds */}
          {ruleOfThirds && (
            <g stroke="rgba(255,255,255,0.28)" strokeWidth="1">
              <line x1={frameX + frameW / 3} y1={frameY} x2={frameX + frameW / 3} y2={frameY + frameH} />
              <line x1={frameX + (2 * frameW) / 3} y1={frameY} x2={frameX + (2 * frameW) / 3} y2={frameY + frameH} />
              <line x1={frameX} y1={frameY + frameH / 3} x2={frameX + frameW} y2={frameY + frameH / 3} />
              <line x1={frameX} y1={frameY + (2 * frameH) / 3} x2={frameX + frameW} y2={frameY + (2 * frameH) / 3} />
            </g>
          )}

          {/* Golden Ratio + Spiral */}
          {goldenRatio && (
            <g stroke="rgba(245,158,11,0.38)" strokeWidth="1" fill="none">
              <line x1={frameX + frameW * 0.382} y1={frameY} x2={frameX + frameW * 0.382} y2={frameY + frameH} />
              <line x1={frameX + frameW * 0.618} y1={frameY} x2={frameX + frameW * 0.618} y2={frameY + frameH} />
              <line x1={frameX} y1={frameY + frameH * 0.382} x2={frameX + frameW} y2={frameY + frameH * 0.382} />
              <line x1={frameX} y1={frameY + frameH * 0.618} x2={frameX + frameW} y2={frameY + frameH * 0.618} />
              <path
                d={`M ${frameX} ${frameY + frameH} Q ${frameX} ${frameY}, ${frameX + frameW * 0.618} ${frameY} Q ${frameX + frameW} ${frameY}, ${frameX + frameW} ${frameY + frameH * 0.618} Q ${frameX + frameW} ${frameY + frameH}, ${frameX + frameW * 0.618} ${frameY + frameH} Q ${frameX + frameW * 0.382} ${frameY + frameH}, ${frameX + frameW * 0.382} ${frameY + frameH * 0.618}`}
                strokeDasharray="4 4"
              />
            </g>
          )}

          {/* Safe Frame */}
          {safeFrame && (
            <g stroke="rgba(56,189,248,0.45)" strokeWidth="1" fill="none" strokeDasharray="5 4">
              <rect
                x={frameX + frameW * 0.05}
                y={frameY + frameH * 0.05}
                width={frameW * 0.9}
                height={frameH * 0.9}
              />
              <rect
                x={frameX + frameW * 0.1}
                y={frameY + frameH * 0.1}
                width={frameW * 0.8}
                height={frameH * 0.8}
              />
            </g>
          )}

          {/* Horizon Line */}
          {horizonLine && (
            <line
              x1={frameX}
              y1={frameY + frameH / 2}
              x2={frameX + frameW}
              y2={frameY + frameH / 2}
              stroke="rgba(52,211,153,0.5)"
              strokeWidth="1"
              strokeDasharray="6 4"
            />
          )}

          {/* Center Cross */}
          {centerCross && (
            <g stroke="rgba(255,255,255,0.55)" strokeWidth="1.2">
              <line x1={frameX + frameW / 2 - 14} y1={frameY + frameH / 2} x2={frameX + frameW / 2 + 14} y2={frameY + frameH / 2} />
              <line x1={frameX + frameW / 2} y1={frameY + frameH / 2 - 14} x2={frameX + frameW / 2} y2={frameY + frameH / 2 + 14} />
            </g>
          )}
        </svg>
      )}

      {/* Redesigned Top Viewport HUD Bar */}
      {!zenMode && <ViewportTopBar />}

      {/* Redesigned Bottom Viewport HUD Bar (frameless, matching Top Bar style) */}
      {!zenMode && (posingMode === 'manual' || posingMode === 'autopose') && (
        <div className="absolute bottom-0 left-0 right-0 z-20 px-2.5 sm:px-3 pb-2.5 pointer-events-none flex flex-col items-center gap-0.5 text-[11px]">
          {posingMode === 'autopose' && activeChar ? <AutoposeQuickBar /> : <ContextToolbar />}
        </div>
      )}

      {/* Drag & Drop Model Overlay */}
      {isDragOver && (
        <div className="absolute inset-4 z-30 rounded-xl border-2 border-dashed border-amber-400 bg-[#111318]/85 flex flex-col items-center justify-center gap-2 pointer-events-none">
          <Upload className="w-8 h-8 text-amber-400" />
          <p className="text-sm font-medium text-white">
            Drop .glb, .gltf, .fbx, or .vrm character to import
          </p>
          <p className="text-xs text-slate-400">
            Scale and Mixamo rig compatibility will be normalized automatically
          </p>
        </div>
      )}

      {/* Loading Indicator */}
      {loadingMessage && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 px-3.5 py-2 rounded-md bg-[#181b22]/95 border border-white/10 flex items-center gap-2 text-xs text-slate-200">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
          <span>{loadingMessage}</span>
        </div>
      )}

      {/* Friendly Error Banner */}
      {errorMessage && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 max-w-md px-3.5 py-2.5 rounded-md bg-red-950/95 border border-red-500/40 flex items-start gap-2.5 text-xs text-red-100">
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <div className="flex-1">{errorMessage}</div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-red-300 hover:text-white font-medium ml-1"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* WebGL Context Lost Fallback */}
      {contextLost && (
        <div className="absolute inset-0 z-40 bg-[#111318] flex flex-col items-center justify-center gap-2 text-center p-6">
          <AlertCircle className="w-8 h-8 text-amber-400" />
          <h3 className="text-sm font-semibold text-white">3D Viewport Suspended</h3>
          <p className="text-xs text-slate-400 max-w-sm">
            WebGL graphics context was interrupted. Waiting for automatic GPU recovery.
          </p>
        </div>
      )}
      {/* Debug Jitter Plot Overlay */}
      {showJitterPlot && <JitterPlotOverlay />}
    </div>
  );
};
