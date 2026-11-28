import { useCallback, useEffect, useRef, useState } from 'react';
import type { SfxName } from '../audio/AudioEngine';
import {
  GUMDROP_CONFIG,
  calculateGumdropRewards,
  createGumdropRun,
  getGumdropColorForFlavor,
  getGumdropColorVisual,
  getGumdropComboMultiplier,
  setGumdropLane,
  shiftGumdropLane,
  stepGumdropRun,
  type FallingGumdrop,
  type GumdropLane,
  type GumdropRewardSummary,
  type GumdropRunState,
} from '../sim/minigames';
import type { GameMode } from '../sim/types';
import { resolveAssetUrl } from '../utils/assets';

export interface GumdropChallengeResultPayload {
  score: number;
  maxCombo: number;
  matchedCount: number;
  caughtCount: number;
  bombsHit: number;
  bombsDodged: number;
  durationSec: number;
  rewards: GumdropRewardSummary;
  isNewHighScore: boolean;
}

export interface GumdropChallengeModalProps {
  beanName: string;
  flavorId: string;
  mode: GameMode;
  highScore: number;
  bestCombo: number;
  runsCompleted: number;
  currentBeanBucks: number;
  /** Optional initial phase for deterministic SSR / unit tests. */
  initialPhase?: 'ready' | 'playing' | 'finished';
  /** Optional initial summary when rendering the finished state directly in tests. */
  initialSummary?: GumdropChallengeResultPayload | null;
  onPlaySfx?: (sfx: SfxName) => void;
  onCompleteRun: (payload: GumdropChallengeResultPayload) => void;
  onClose: () => void;
}

interface FloatingCanvasPop {
  id: number;
  lane: GumdropLane;
  y: number;
  text: string;
  color: string;
  age: number;
  lifetime: number;
}

interface LiveHudSnapshot {
  score: number;
  combo: number;
  multiplier: number;
  remainingSec: number;
  playerLane: GumdropLane;
  matchedCount: number;
  bombsHit: number;
}

const LANE_CENTERS: readonly [number, number, number] = [1 / 6, 3 / 6, 5 / 6];
const LANE_LABELS: readonly [string, string, string] = ['Left', 'Center', 'Right'];

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawGumdropItem(
  ctx: CanvasRenderingContext2D,
  item: FallingGumdrop,
  width: number,
  height: number,
  timeSec: number,
  targetColor: GumdropRunState['targetColor'],
): void {
  const cx = LANE_CENTERS[item.lane] * width + Math.sin(timeSec * 4.2 + item.wobblePhase) * 2.5;
  const cy = item.y * height;
  const r = Math.max(15, item.radius * Math.min(width, height));

  ctx.save();
  ctx.translate(cx, cy);

  if (item.kind === 'sour_bomb') {
    // Pulsing caution halo
    const pulse = 0.85 + Math.sin(timeSec * 12 + item.wobblePhase) * 0.15;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.32 * pulse, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(130, 32, 168, 0.16)';
    ctx.fill();

    // Spiky sour bomb star outline
    ctx.beginPath();
    const spikes = 8;
    for (let i = 0; i < spikes * 2; i += 1) {
      const ang = (i * Math.PI) / spikes + timeSec * 1.8;
      const dist = i % 2 === 0 ? r * 1.16 : r * 0.82;
      const px = Math.cos(ang) * dist;
      const py = Math.sin(ang) * dist;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = '#5c2a7a';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#a3e635';
    ctx.stroke();

    // Inner sour core
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.68, 0, Math.PI * 2);
    ctx.fillStyle = '#3b1554';
    ctx.fill();

    // Grumpy X eyes + frown
    ctx.strokeStyle = '#bef264';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-6, -4);
    ctx.lineTo(-2, 0);
    ctx.moveTo(-2, -4);
    ctx.lineTo(-6, 0);
    ctx.moveTo(2, -4);
    ctx.lineTo(6, 0);
    ctx.moveTo(6, -4);
    ctx.lineTo(2, 0);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 7, 4.5, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();

    ctx.restore();
    return;
  }

  const isTarget = item.kind === 'rainbow' || item.color === targetColor;
  const visual = getGumdropColorVisual(item.color);

  // Target-color soft aura so matching drops read effortlessly at 60 FPS
  if (isTarget) {
    ctx.beginPath();
    ctx.arc(0, 2, r * 1.32, 0, Math.PI * 2);
    ctx.fillStyle =
      item.kind === 'rainbow' ? 'rgba(255, 214, 70, 0.34)' : 'rgba(255, 255, 255, 0.55)';
    ctx.fill();
  }

  // Classic plump candy gumdrop dome silhouette
  ctx.beginPath();
  ctx.moveTo(-r * 0.92, r * 0.65);
  ctx.bezierCurveTo(-r * 0.98, -r * 0.35, -r * 0.58, -r * 1.05, 0, -r * 1.05);
  ctx.bezierCurveTo(r * 0.58, -r * 1.05, r * 0.98, -r * 0.35, r * 0.92, r * 0.65);
  ctx.quadraticCurveTo(0, r * 0.95, -r * 0.92, r * 0.65);
  ctx.closePath();

  if (item.kind === 'rainbow') {
    const grad = ctx.createLinearGradient(-r, -r, r, r);
    grad.addColorStop(0, '#ff4d84');
    grad.addColorStop(0.35, '#ffd43b');
    grad.addColorStop(0.7, '#38d47b');
    grad.addColorStop(1, '#3b9eff');
    ctx.fillStyle = grad;
  } else {
    const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.4, r * 0.15, 0, 0, r * 1.2);
    grad.addColorStop(0, visual.highlight);
    grad.addColorStop(0.52, visual.fill);
    grad.addColorStop(1, visual.border);
    ctx.fillStyle = grad;
  }
  ctx.fill();

  ctx.lineWidth = isTarget ? 2.5 : 1.5;
  ctx.strokeStyle = item.kind === 'rainbow' ? '#ffffff' : isTarget ? '#ffffff' : visual.border;
  ctx.stroke();

  // Glossy candy specular bean highlight
  ctx.beginPath();
  ctx.ellipse(-r * 0.32, -r * 0.36, r * 0.24, r * 0.13, -0.55, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.fill();

  // Tiny sugar-crystal sparkles
  ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
  ctx.beginPath();
  ctx.arc(r * 0.28, 0.12 * r, 1.8, 0, Math.PI * 2);
  ctx.arc(-r * 0.12, 0.36 * r, 1.5, 0, Math.PI * 2);
  ctx.arc(r * 0.42, -0.18 * r, 1.4, 0, Math.PI * 2);
  ctx.fill();

  if (item.kind === 'rainbow') {
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★', 0, 2);
  }

  ctx.restore();
}

function renderGumdropCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  run: GumdropRunState,
  pops: readonly FloatingCanvasPop[],
  smoothLaneX: number,
  timeSec: number,
): void {
  ctx.clearRect(0, 0, width, height);

  // Soft pastel candy-sky backdrop
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, '#dff3ff');
  bg.addColorStop(0.68, '#fff7fb');
  bg.addColorStop(1, '#d8f7e3');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const laneW = width / 3;
  const visual = getGumdropColorVisual(run.targetColor);

  // Highlight active lane with gentle translucent candy tint
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.fillRect(run.playerLane * laneW, 0, laneW, height);

  // Lane divider lines
  ctx.strokeStyle = 'rgba(130, 95, 138, 0.14)';
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 7]);
  for (let i = 1; i <= 2; i += 1) {
    ctx.beginPath();
    ctx.moveTo(i * laneW, 8);
    ctx.lineTo(i * laneW, height - 10);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Catch zone subtle guide band
  const trampY = GUMDROP_CONFIG.trampolineY * height;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.fillRect(0, trampY - 12, width, 24);

  // Falling gumdrops & sour bombs
  for (const item of run.items) {
    drawGumdropItem(ctx, item, width, height, timeSec, run.targetColor);
  }

  // Bouncy Jelly Trampoline + smiling Jelly Bean
  const beanX = smoothLaneX * width;
  const bounce = run.trampolineBounce;
  const squashX = 1 + bounce * 0.16;
  const squashY = 1 - bounce * 0.14;
  const stunShake = run.stunRemainingSec > 0 ? Math.sin(timeSec * 48) * 5 : 0;

  ctx.save();
  ctx.translate(beanX + stunShake, trampY + 12);

  // Trampoline shadow
  ctx.beginPath();
  ctx.ellipse(0, 14, laneW * 0.34, 6, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(59, 34, 64, 0.14)';
  ctx.fill();

  // Trampoline springs
  ctx.strokeStyle = '#d48fb0';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-laneW * 0.24, 4);
  ctx.lineTo(-laneW * 0.28, 13);
  ctx.moveTo(laneW * 0.24, 4);
  ctx.lineTo(laneW * 0.28, 13);
  ctx.stroke();

  // Bouncy jelly pad
  ctx.save();
  ctx.scale(squashX, squashY);
  const padW = laneW * 0.72;
  const padH = 15;
  drawRoundedRect(ctx, -padW / 2, -padH / 2, padW, padH, 8);
  ctx.fillStyle = run.stunRemainingSec > 0 ? '#a855f7' : visual.fill;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.restore();

  // Cute glossy Jelly Bean bouncing on the trampoline!
  const beanLift = -16 - bounce * 16 + Math.sin(timeSec * 7.5) * 2.5;
  ctx.save();
  ctx.translate(0, beanLift);
  ctx.scale(1 - bounce * 0.08, 1 + bounce * 0.12);

  const beanGrad = ctx.createRadialGradient(-6, -8, 3, 0, 0, 24);
  beanGrad.addColorStop(0, visual.highlight);
  beanGrad.addColorStop(0.6, visual.fill);
  beanGrad.addColorStop(1, visual.border);

  ctx.beginPath();
  ctx.ellipse(0, 0, 18, 21, 0, 0, Math.PI * 2);
  ctx.fillStyle = beanGrad;
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  // Gloss highlight
  ctx.beginPath();
  ctx.ellipse(-6, -9, 5, 3, -0.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
  ctx.fill();

  // Expressive eyes
  ctx.fillStyle = '#3b2240';
  if (run.stunRemainingSec > 0) {
    ctx.strokeStyle = '#3b2240';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-8, -4);
    ctx.lineTo(-4, 0);
    ctx.moveTo(-4, -4);
    ctx.lineTo(-8, 0);
    ctx.moveTo(4, -4);
    ctx.lineTo(8, 0);
    ctx.moveTo(8, -4);
    ctx.lineTo(4, 0);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(-6, -2, 2.8, 0, Math.PI * 2);
    ctx.arc(6, -2, 2.8, 0, Math.PI * 2);
    ctx.fill();
    // Eye shine
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-6.8, -3, 1, 0, Math.PI * 2);
    ctx.arc(5.2, -3, 1, 0, Math.PI * 2);
    ctx.fill();
  }

  // Happy smile or sour grimace
  ctx.strokeStyle = '#3b2240';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (run.stunRemainingSec > 0) {
    ctx.arc(0, 7, 4, Math.PI * 1.15, Math.PI * 1.85);
  } else {
    ctx.arc(0, 2, 4.5, 0.15 * Math.PI, 0.85 * Math.PI);
  }
  ctx.stroke();

  ctx.restore();
  ctx.restore();

  // Floating score & combo pops
  for (const pop of pops) {
    const t = Math.min(1, pop.age / pop.lifetime);
    const alpha = 1 - t * t;
    const px = LANE_CENTERS[pop.lane] * width;
    const py = pop.y * height - t * 34;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '900 14px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#ffffff';
    ctx.strokeText(pop.text, px, py);
    ctx.fillStyle = pop.color;
    ctx.fillText(pop.text, px, py);
    ctx.restore();
  }
}

/**
 * One-thumb 45-second Gumdrop Challenge Mini-Game Modal (DESIGN.md §3.8, PR-16).
 * - Runs a 60 FPS canvas playfield with DPR cap 2 and zero per-frame React re-renders.
 * - Supports tap-on-lane, horizontal swipe, bottom thumb-zone lane pads, and arrow keys.
 * - Reliably awards 4–12 Bean Bucks, 30–100 Jelly Coins, and XP on run completion.
 */
export function GumdropChallengeModal({
  beanName,
  flavorId,
  mode,
  highScore,
  bestCombo,
  runsCompleted,
  currentBeanBucks,
  initialPhase = 'ready',
  initialSummary = null,
  onPlaySfx,
  onCompleteRun,
  onClose,
}: GumdropChallengeModalProps) {
  const targetColor = getGumdropColorForFlavor(flavorId);
  const colorVisual = getGumdropColorVisual(targetColor);

  const [phase, setPhase] = useState<'ready' | 'playing' | 'finished'>(initialPhase);
  const [summary, setSummary] = useState<GumdropChallengeResultPayload | null>(initialSummary);
  const [hud, setHud] = useState<LiveHudSnapshot>(() => ({
    score: 0,
    combo: 0,
    multiplier: 1,
    remainingSec: GUMDROP_CONFIG.durationSec,
    playerLane: 1,
    matchedCount: 0,
    bombsHit: 0,
  }));

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const runRef = useRef<GumdropRunState>(
    createGumdropRun({
      flavorId,
      mode,
      seed: Date.now() ^ (runsCompleted * 2654435761),
    }),
  );
  const smoothLaneXRef = useRef<number>(LANE_CENTERS[1]);
  const popsRef = useRef<FloatingCanvasPop[]>([]);
  const nextPopIdRef = useRef(1);
  const completedRef = useRef(false);
  const swipeStartXRef = useRef<number | null>(null);
  const swipeShiftedRef = useRef(false);
  const lastHudSyncMsRef = useRef(0);

  const highScoreRef = useRef(highScore);
  highScoreRef.current = highScore;

  const onPlaySfxRef = useRef(onPlaySfx);
  onPlaySfxRef.current = onPlaySfx;

  const onCompleteRunRef = useRef(onCompleteRun);
  onCompleteRunRef.current = onCompleteRun;

  const startNewRun = useCallback(() => {
    const freshSeed = (Date.now() ^ ((runsCompleted + 1) * 0x9e3779b1)) >>> 0;
    const fresh = createGumdropRun({
      flavorId,
      mode,
      seed: freshSeed,
    });
    runRef.current = fresh;
    smoothLaneXRef.current = LANE_CENTERS[fresh.playerLane];
    popsRef.current = [];
    completedRef.current = false;
    lastHudSyncMsRef.current = 0;
    setSummary(null);
    setHud({
      score: 0,
      combo: 0,
      multiplier: 1,
      remainingSec: fresh.remainingSec,
      playerLane: fresh.playerLane,
      matchedCount: 0,
      bombsHit: 0,
    });
    setPhase('playing');
    onPlaySfxRef.current?.('tap');
  }, [flavorId, mode, runsCompleted]);

  const moveToLane = useCallback((lane: GumdropLane) => {
    const next = setGumdropLane(runRef.current, lane);
    if (next !== runRef.current) {
      runRef.current = next;
      setHud((prev) => (prev.playerLane === lane ? prev : { ...prev, playerLane: lane }));
    }
  }, []);

  const shiftLane = useCallback((delta: -1 | 1) => {
    const next = shiftGumdropLane(runRef.current, delta);
    if (next !== runRef.current) {
      runRef.current = next;
      setHud((prev) =>
        prev.playerLane === next.playerLane ? prev : { ...prev, playerLane: next.playerLane },
      );
    }
  }, []);

  // Desktop keyboard controls (ArrowLeft / ArrowRight / A / D / 1 / 2 / 3)
  useEffect(() => {
    if (phase !== 'playing') return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft' || event.key === 'a' || event.key === 'A') {
        event.preventDefault();
        shiftLane(-1);
      } else if (event.key === 'ArrowRight' || event.key === 'd' || event.key === 'D') {
        event.preventDefault();
        shiftLane(1);
      } else if (event.key === '1') {
        moveToLane(0);
      } else if (event.key === '2') {
        moveToLane(1);
      } else if (event.key === '3') {
        moveToLane(2);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [phase, shiftLane, moveToLane]);

  // 60 FPS Canvas loop during active play
  useEffect(() => {
    if (phase !== 'playing') {
      return undefined;
    }

    let rafId = 0;
    let lastTime = performance.now();
    let elapsedVisual = 0;

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsedVisual += dt;

      const stepped = stepGumdropRun(runRef.current, dt);
      runRef.current = stepped.state;

      // Smooth trampoline slide interpolation
      const targetX = LANE_CENTERS[stepped.state.playerLane];
      smoothLaneXRef.current += (targetX - smoothLaneXRef.current) * Math.min(1, dt * 22);

      // Process discrete feedback events -> SFX & canvas popups
      let hudDirty = false;
      for (const ev of stepped.events) {
        if (ev.type === 'match') {
          hudDirty = true;
          const isCombo = ev.combo >= GUMDROP_CONFIG.comboStepSize;
          onPlaySfxRef.current?.(isCombo ? 'gumdrop_combo' : 'gumdrop_catch');
          popsRef.current.push({
            id: nextPopIdRef.current++,
            lane: ev.lane,
            y: GUMDROP_CONFIG.trampolineY - 0.08,
            text: isCombo ? `+${ev.pointsDelta} ×${ev.multiplier.toFixed(1)}!` : `+${ev.pointsDelta}`,
            color: colorVisual.border,
            age: 0,
            lifetime: 0.72,
          });
        } else if (ev.type === 'rainbow') {
          hudDirty = true;
          onPlaySfxRef.current?.('gumdrop_combo');
          popsRef.current.push({
            id: nextPopIdRef.current++,
            lane: ev.lane,
            y: GUMDROP_CONFIG.trampolineY - 0.1,
            text: `★ +${ev.pointsDelta}!`,
            color: '#c27c00',
            age: 0,
            lifetime: 0.85,
          });
        } else if (ev.type === 'sweet') {
          hudDirty = true;
          onPlaySfxRef.current?.('gumdrop_catch');
          popsRef.current.push({
            id: nextPopIdRef.current++,
            lane: ev.lane,
            y: GUMDROP_CONFIG.trampolineY - 0.06,
            text: `+${ev.pointsDelta}`,
            color: '#6b4f73',
            age: 0,
            lifetime: 0.58,
          });
        } else if (ev.type === 'bomb') {
          hudDirty = true;
          onPlaySfxRef.current?.('gumdrop_bomb');
          popsRef.current.push({
            id: nextPopIdRef.current++,
            lane: ev.lane,
            y: GUMDROP_CONFIG.trampolineY - 0.08,
            text: ev.pointsDelta < 0 ? `SOUR! ${ev.pointsDelta}` : 'SOUR!',
            color: '#7c2d9c',
            age: 0,
            lifetime: 0.85,
          });
        } else if (ev.type === 'miss') {
          hudDirty = true;
        }
      }

      // Advance floating popups
      if (popsRef.current.length > 0) {
        const alive: FloatingCanvasPop[] = [];
        for (const pop of popsRef.current) {
          const nextAge = pop.age + dt;
          if (nextAge < pop.lifetime) {
            alive.push({ ...pop, age: nextAge });
          }
        }
        popsRef.current = alive;
      }

      // Draw to DPR-capped canvas
      const canvas = canvasRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const targetW = Math.round(rect.width * dpr);
          const targetH = Math.round(rect.height * dpr);
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.save();
            ctx.scale(dpr, dpr);
            renderGumdropCanvas(
              ctx,
              rect.width,
              rect.height,
              stepped.state,
              popsRef.current,
              smoothLaneXRef.current,
              elapsedVisual,
            );
            ctx.restore();
          }
        }
      }

      // Throttled HUD sync (~10 Hz or immediately on score/combo change)
      if (hudDirty || now - lastHudSyncMsRef.current >= 100) {
        lastHudSyncMsRef.current = now;
        setHud({
          score: stepped.state.score,
          combo: stepped.state.combo,
          multiplier: getGumdropComboMultiplier(stepped.state.combo),
          remainingSec: stepped.state.remainingSec,
          playerLane: stepped.state.playerLane,
          matchedCount: stepped.state.matchedCount,
          bombsHit: stepped.state.bombsHit,
        });
      }

      if (stepped.state.phase === 'finished') {
        if (!completedRef.current) {
          completedRef.current = true;
          const rewards = calculateGumdropRewards({
            score: stepped.state.score,
            maxCombo: stepped.state.maxCombo,
            matchedCount: stepped.state.matchedCount,
            bombsHit: stepped.state.bombsHit,
          });
          const payload: GumdropChallengeResultPayload = {
            score: stepped.state.score,
            maxCombo: stepped.state.maxCombo,
            matchedCount: stepped.state.matchedCount,
            caughtCount: stepped.state.caughtCount,
            bombsHit: stepped.state.bombsHit,
            bombsDodged: stepped.state.bombsDodged,
            durationSec: stepped.state.elapsedSec,
            rewards,
            isNewHighScore: stepped.state.score > highScoreRef.current,
          };
          onPlaySfxRef.current?.('gumdrop_win');
          setSummary(payload);
          setPhase('finished');
          onCompleteRunRef.current(payload);
        }
        return;
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [phase, colorVisual.border]);

  const handleCanvasPointerDown = useCallback(
    (clientX: number) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      swipeStartXRef.current = clientX;
      swipeShiftedRef.current = false;
      const ratio = (clientX - rect.left) / rect.width;
      const lane = (ratio < 1 / 3 ? 0 : ratio < 2 / 3 ? 1 : 2) as GumdropLane;
      moveToLane(lane);
    },
    [moveToLane],
  );

  const handleCanvasPointerMove = useCallback(
    (clientX: number, buttons: number, pointerType: string) => {
      if (buttons === 0 && pointerType !== 'touch') return;
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;

      if (swipeStartXRef.current !== null && !swipeShiftedRef.current) {
        const dx = clientX - swipeStartXRef.current;
        if (Math.abs(dx) >= 34) {
          swipeShiftedRef.current = true;
          shiftLane(dx > 0 ? 1 : -1);
          swipeStartXRef.current = clientX;
          swipeShiftedRef.current = false;
          return;
        }
      }

      const ratio = (clientX - rect.left) / rect.width;
      const lane = (ratio < 1 / 3 ? 0 : ratio < 2 / 3 ? 1 : 2) as GumdropLane;
      moveToLane(lane);
    },
    [moveToLane, shiftLane],
  );

  const handleCanvasPointerUp = useCallback(() => {
    swipeStartXRef.current = null;
    swipeShiftedRef.current = false;
  }, []);

  const timerPct = Math.max(
    0,
    Math.min(100, (hud.remainingSec / GUMDROP_CONFIG.durationSec) * 100),
  );
  const displayedHighScore = summary
    ? Math.max(highScore, summary.score)
    : highScore;

  return (
    <div
      className="modal-backdrop gumdrop-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gumdrop-modal-title"
    >
      <div className="gumdrop-card">
        <header className="gumdrop-header">
          <div className="gumdrop-title-row">
            <img
              src={resolveAssetUrl('assets/icons/gumdrop.png')}
              alt=""
              aria-hidden="true"
              className="gumdrop-hero-icon"
              width={42}
              height={42}
            />
            <div>
              <p className="dialogue-eyebrow">
                {mode === 'baby' ? 'BABY MODE • FASTER DROPS' : 'BEAN BUCKS MINI-GAME'}
              </p>
              <h2 id="gumdrop-modal-title" className="gumdrop-title">
                Gumdrop Challenge
              </h2>
            </div>
          </div>

          <button
            type="button"
            className="tile-action-close"
            onClick={onClose}
            aria-label="Close Gumdrop Challenge"
          >
            ✕
          </button>
        </header>

        {phase === 'ready' && (
          <div className="gumdrop-ready-stage">
            <div className="gumdrop-target-banner">
              <span
                className="gumdrop-color-dot"
                style={{
                  background: `radial-gradient(circle at 30% 30%, ${colorVisual.highlight}, ${colorVisual.fill})`,
                  borderColor: colorVisual.border,
                }}
                aria-hidden="true"
              />
              <div className="gumdrop-target-copy">
                <strong>
                  {beanName}&apos;s Match Color: {colorVisual.label}
                </strong>
                <span>Catch matching gumdrops to chain up to ×4.0 combos!</span>
              </div>
            </div>

            <ul className="gumdrop-rules-list">
              <li>
                <span className="gumdrop-rule-badge" aria-hidden="true">
                  🍬
                </span>
                <span>
                  Tap any of the <strong>3 lanes</strong> (or swipe!) to move the jelly trampoline.
                </span>
              </li>
              <li>
                <span className="gumdrop-rule-badge" aria-hidden="true">
                  ★
                </span>
                <span>
                  Catch <strong>Rainbow Gumdrops</strong> for wild 2× combo bursts!
                </span>
              </li>
              <li>
                <span className="gumdrop-rule-badge" aria-hidden="true">
                  💣
                </span>
                <span>
                  Dodge spiky <strong>Sour Bombs</strong> — they break your combo!
                </span>
              </li>
            </ul>

            <div className="play-stats-row" aria-label="Your Gumdrop Challenge records">
              <div className="play-stat-box">
                <span className="play-stat-label">High Score</span>
                <strong className="play-stat-val">{highScore}</strong>
              </div>
              <div className="play-stat-box">
                <span className="play-stat-label">Best Combo</span>
                <strong className="play-stat-val">×{bestCombo}</strong>
              </div>
              <div className="play-stat-box">
                <span className="play-stat-label">Bean Bucks</span>
                <strong className="play-stat-val">{currentBeanBucks} BB</strong>
              </div>
            </div>

            <div className="gumdrop-payout-note">
              Finish the {GUMDROP_CONFIG.durationSec}-second run to earn{' '}
              <strong>
                {GUMDROP_CONFIG.minBeanBucks}–{GUMDROP_CONFIG.maxBeanBucks} Bean Bucks
              </strong>{' '}
              +{' '}
              <strong>
                {GUMDROP_CONFIG.minJellyCoins}–{GUMDROP_CONFIG.maxJellyCoins} Jelly Coins
              </strong>{' '}
              + XP!
            </div>

            <button
              type="button"
              className="primary-cta-button play-launch-cta"
              onClick={startNewRun}
            >
              Start {GUMDROP_CONFIG.durationSec}s Gumdrop Challenge!
            </button>
          </div>
        )}

        {phase === 'playing' && (
          <div className="gumdrop-play-stage">
            <div className="gumdrop-live-bar">
              <div className="gumdrop-live-stat">
                <span className="gumdrop-live-label">Score</span>
                <strong className="gumdrop-live-val">{hud.score}</strong>
              </div>
              <div className="gumdrop-live-stat gumdrop-live-stat--center">
                <span className="gumdrop-live-label">Match</span>
                <span className="gumdrop-match-pill">
                  <span
                    className="gumdrop-mini-dot"
                    style={{ background: colorVisual.fill, borderColor: colorVisual.border }}
                    aria-hidden="true"
                  />
                  <span>{colorVisual.label}</span>
                </span>
              </div>
              <div className="gumdrop-live-stat gumdrop-live-stat--right">
                <span className="gumdrop-live-label">
                  {hud.combo >= GUMDROP_CONFIG.comboStepSize
                    ? `Combo ×${hud.multiplier.toFixed(1)}`
                    : 'Time'}
                </span>
                <strong
                  className={`gumdrop-live-val${
                    hud.remainingSec <= 10 ? ' gumdrop-live-val--urgent' : ''
                  }`}
                >
                  {Math.ceil(hud.remainingSec)}s
                </strong>
              </div>
            </div>

            <div
              className="gumdrop-timer-track"
              role="progressbar"
              aria-label="Gumdrop Challenge time remaining"
              aria-valuenow={Math.ceil(hud.remainingSec)}
              aria-valuemin={0}
              aria-valuemax={GUMDROP_CONFIG.durationSec}
            >
              <div className="gumdrop-timer-fill" style={{ width: `${timerPct}%` }} />
            </div>

            <div className="gumdrop-arena-wrap">
              <canvas
                ref={canvasRef}
                className="gumdrop-canvas"
                onPointerDown={(e) => handleCanvasPointerDown(e.clientX)}
                onPointerMove={(e) =>
                  handleCanvasPointerMove(e.clientX, e.buttons, e.pointerType)
                }
                onPointerUp={handleCanvasPointerUp}
                onPointerCancel={handleCanvasPointerUp}
                aria-label="Gumdrop Challenge 3-lane playfield"
              />
              {hud.combo >= 2 && (
                <div className="gumdrop-combo-pill" role="status" aria-live="polite">
                  🔥 {hud.combo} Streak • ×{hud.multiplier.toFixed(1)}
                </div>
              )}
            </div>

            <div className="gumdrop-lane-controls" role="group" aria-label="Trampoline lanes">
              {([0, 1, 2] as const).map((lane) => {
                const active = hud.playerLane === lane;
                return (
                  <button
                    key={lane}
                    type="button"
                    className={`gumdrop-lane-btn${active ? ' gumdrop-lane-btn--active' : ''}`}
                    aria-pressed={active}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      moveToLane(lane);
                    }}
                    onClick={() => moveToLane(lane)}
                  >
                    <span className="gumdrop-lane-arrow" aria-hidden="true">
                      {lane === 0 ? '◀' : lane === 1 ? '●' : '▶'}
                    </span>
                    <span>{LANE_LABELS[lane]}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {phase === 'finished' && summary && (
          <div className="gumdrop-finish-stage">
            <div className="gumdrop-grade-banner">
              <span className="gumdrop-grade-chip">{summary.rewards.grade}</span>
              {summary.isNewHighScore && (
                <span className="gumdrop-record-chip">🏆 NEW HIGH SCORE!</span>
              )}
            </div>

            <div className="gumdrop-final-score-block">
              <span className="gumdrop-final-label">Final Score</span>
              <strong className="gumdrop-final-score">{summary.score}</strong>
              <span className="gumdrop-final-sub">
                Best: {displayedHighScore} • Max Combo: ×{summary.maxCombo} • Matches:{' '}
                {summary.matchedCount}
              </span>
            </div>

            <div className="gumdrop-payout-grid" aria-label="Rewards earned">
              <div className="gumdrop-payout-tile gumdrop-payout-tile--buck">
                <img
                  src={resolveAssetUrl('assets/icons/bean_buck.png')}
                  alt=""
                  aria-hidden="true"
                  width={30}
                  height={30}
                />
                <strong>+{summary.rewards.beanBucks} BB</strong>
                <span>Bean Bucks</span>
              </div>
              <div className="gumdrop-payout-tile gumdrop-payout-tile--coin">
                <img
                  src={resolveAssetUrl('assets/icons/jelly_coin.png')}
                  alt=""
                  aria-hidden="true"
                  width={30}
                  height={30}
                />
                <strong>+{summary.rewards.jellyCoins} JC</strong>
                <span>Jelly Coins</span>
              </div>
              <div className="gumdrop-payout-tile gumdrop-payout-tile--xp">
                <span className="gumdrop-xp-star" aria-hidden="true">
                  ✨
                </span>
                <strong>+{summary.rewards.xp} XP</strong>
                <span>{beanName} Mood ↑</span>
              </div>
            </div>

            <div className="dialogue-actions">
              <button
                type="button"
                className="primary-cta-button play-launch-cta"
                onClick={startNewRun}
              >
                Play Again ({GUMDROP_CONFIG.durationSec}s)
              </button>
              <button type="button" className="dialogue-secondary-btn" onClick={onClose}>
                Back to Island
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
