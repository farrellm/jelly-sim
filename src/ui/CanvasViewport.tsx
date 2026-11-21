import { useEffect, useRef, useState } from 'react';
import type { ProjectedBubblePosition } from '../render/BeanView';
import type { ProjectedFloatingPopup } from '../render/IslandView';
import type { ProjectedNpcIndicator } from '../render/NpcView';
import { SceneManager, type SceneStatus } from '../render/SceneManager';

export interface CanvasViewportProps {
  lowPowerMode?: boolean;
  onPadSelect?: (padName: string | null) => void;
  onBeanTap?: (beanId: string) => void;
  onNpcTap?: (npcId: string) => void;
  onFeatherTap?: (featherId: string) => void;
  onFrameUpdate?: (
    dtSeconds: number,
    bubblePosition: ProjectedBubblePosition | null,
    floatingPopups?: readonly ProjectedFloatingPopup[],
    npcIndicator?: ProjectedNpcIndicator | null,
  ) => void;
  onSceneReady?: (manager: SceneManager | null) => void;
}

export function CanvasViewport({
  lowPowerMode = false,
  onPadSelect,
  onBeanTap,
  onNpcTap,
  onFeatherTap,
  onFrameUpdate,
  onSceneReady,
}: CanvasViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const managerRef = useRef<SceneManager | null>(null);
  const onPadSelectRef = useRef(onPadSelect);
  const onBeanTapRef = useRef(onBeanTap);
  const onNpcTapRef = useRef(onNpcTap);
  const onFeatherTapRef = useRef(onFeatherTap);
  const onFrameUpdateRef = useRef(onFrameUpdate);
  const onSceneReadyRef = useRef(onSceneReady);

  const [status, setStatus] = useState<SceneStatus>('loading');
  const [statusMessage, setStatusMessage] = useState<string | undefined>(undefined);

  onPadSelectRef.current = onPadSelect;
  onBeanTapRef.current = onBeanTap;
  onNpcTapRef.current = onNpcTap;
  onFeatherTapRef.current = onFeatherTap;
  onFrameUpdateRef.current = onFrameUpdate;
  onSceneReadyRef.current = onSceneReady;

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) {
      return;
    }

    let manager: SceneManager | null = null;
    try {
      manager = new SceneManager({
        canvas,
        container,
        lowPowerMode,
        onStatusChange: (nextStatus, message) => {
          setStatus(nextStatus);
          setStatusMessage(message);
        },
        onPadSelect: (padName) => {
          onPadSelectRef.current?.(padName);
        },
        onBeanTap: (beanId) => {
          onBeanTapRef.current?.(beanId);
        },
        onNpcTap: (npcId) => {
          onNpcTapRef.current?.(npcId);
        },
        onFeatherTap: (featherId) => {
          onFeatherTapRef.current?.(featherId);
        },
        onFrameUpdate: (dtSeconds, bubblePosition, floatingPopups, npcIndicator) => {
          onFrameUpdateRef.current?.(dtSeconds, bubblePosition, floatingPopups, npcIndicator);
        },
      });
      managerRef.current = manager;
      onSceneReadyRef.current?.(manager);
    } catch (error: unknown) {
      setStatus('error');
      setStatusMessage(
        error instanceof Error ? error.message : 'Unable to start 3D island diorama.',
      );
    }

    return () => {
      onSceneReadyRef.current?.(null);
      managerRef.current = null;
      manager?.dispose();
    };
  }, []);

  useEffect(() => {
    managerRef.current?.setLowPowerMode(lowPowerMode);
  }, [lowPowerMode]);

  return (
    <div ref={containerRef} className="canvas-viewport" aria-label="3D starter island diorama">
      <canvas ref={canvasRef} className="diorama-canvas" />

      {status === 'loading' && (
        <div className="viewport-status-pill" role="status" aria-live="polite">
          Loading Starter Island...
        </div>
      )}

      {(status === 'context-lost' || status === 'error') && (
        <div className="viewport-fallback-card" role="alert">
          <p className="stage-eyebrow">
            {status === 'context-lost' ? 'Graphics Paused' : 'WebGL Unavailable'}
          </p>
          <p className="stage-copy">
            {statusMessage ?? 'Please reload to restore the 3D island diorama.'}
          </p>
        </div>
      )}
    </div>
  );
}
