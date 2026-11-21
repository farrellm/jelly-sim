import { useCallback, useEffect, useRef, useState } from 'react';
import { FARM_CONFIG } from '../sim/farm';
import type { WeatherType } from '../sim/types';
import { resolveAssetUrl } from '../utils/assets';

export interface FeatherKnitOverlayProps {
  beanName: string;
  parentTitle: string;
  feathers: number;
  blankets: number;
  hasFeatherLoom: boolean;
  weather: WeatherType;
  isCold: boolean;
  onCatchFeather: () => void;
  onKnitBlanket: () => void;
  onWrapBlanket: () => void;
  onClose: () => void;
}

type OverlayPhase = 'catch' | 'knit' | 'wrapped_ready';

interface FallingFeatherSprite {
  id: number;
  baseX: number;
  x: number;
  y: number;
  speedY: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
}

const REQUIRED_FEATHERS = FARM_CONFIG.feathersPerBlanket;
const REQUIRED_STITCHES = 3;

/**
 * One-thumb iPhone Feather Catch & 3-Swipe Blanket Knitting Mini-Game (DESIGN.md §3.8, PR-13):
 * - Phase 1 (Catch): Drag your Jelly Bean left/right across the chilly breeze (or tap drifting feathers)
 *   to gather 5 pastel feathers.
 * - Phase 2 (Knit): Trace 3 quick horizontal stitch swipes (or tap Stitch) to knit a Cozy Feather Blanket.
 * - Phase 3 (Wrap): One-tap to drape the freshly knitted 3D blanket onto your Jelly Bean (+100% Warmth!).
 */
export function FeatherKnitOverlay({
  beanName,
  parentTitle,
  feathers,
  blankets,
  hasFeatherLoom,
  weather,
  isCold,
  onCatchFeather,
  onKnitBlanket,
  onWrapBlanket,
  onClose,
}: FeatherKnitOverlayProps) {
  const [phase, setPhase] = useState<OverlayPhase>(() =>
    feathers >= REQUIRED_FEATHERS ? 'knit' : 'catch',
  );
  const [beanX, setBeanX] = useState(50);
  const [sprites, setSprites] = useState<FallingFeatherSprite[]>([
    { id: 1, baseX: 28, x: 28, y: 18, speedY: 22, swayAmp: 9, swayFreq: 2.2, phase: 0.4 },
    { id: 2, baseX: 70, x: 70, y: 42, speedY: 20, swayAmp: 10, swayFreq: 1.9, phase: 2.1 },
  ]);
  const [catchPop, setCatchPop] = useState<string | null>(null);
  const [stitches, setStitches] = useState(0);
  const [swipeProgress, setSwipeProgress] = useState(0);

  const arenaRef = useRef<HTMLDivElement | null>(null);
  const stitchTrackRef = useRef<HTMLDivElement | null>(null);
  const beanXRef = useRef(beanX);
  const feathersRef = useRef(feathers);
  const nextSpriteIdRef = useRef(3);
  const spawnCooldownRef = useRef(0.55);
  const elapsedRef = useRef(0);
  const swipeStartXRef = useRef<number | null>(null);
  const swipeCompletedInDragRef = useRef(false);
  const catchPopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  beanXRef.current = beanX;
  feathersRef.current = feathers;

  const flashCatchPop = useCallback((text: string) => {
    setCatchPop(text);
    if (catchPopTimerRef.current !== null) {
      clearTimeout(catchPopTimerRef.current);
    }
    catchPopTimerRef.current = setTimeout(() => {
      setCatchPop(null);
      catchPopTimerRef.current = null;
    }, 850);
  }, []);

  useEffect(() => {
    return () => {
      if (catchPopTimerRef.current !== null) {
        clearTimeout(catchPopTimerRef.current);
      }
    };
  }, []);

  // Automatically advance from Catch -> Knit once 5 feathers are gathered
  useEffect(() => {
    if (phase === 'catch' && feathers >= REQUIRED_FEATHERS) {
      setPhase('knit');
    }
  }, [phase, feathers]);

  // Lightweight 60 FPS requestAnimationFrame loop for the Feather Catch breeze lane
  useEffect(() => {
    if (phase !== 'catch') {
      return undefined;
    }

    let rafId = 0;
    let lastTime = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsedRef.current += dt;
      spawnCooldownRef.current -= dt;

      let caughtThisFrame = 0;

      setSprites((prev) => {
        const next: FallingFeatherSprite[] = [];
        for (const sprite of prev) {
          const nextY = sprite.y + sprite.speedY * dt;
          const nextX = Math.max(
            10,
            Math.min(
              90,
              sprite.baseX +
                Math.sin(elapsedRef.current * sprite.swayFreq + sprite.phase) * sprite.swayAmp,
            ),
          );

          // Check catch zone around the Larva Jelly Bean
          if (nextY >= 68 && nextY <= 91 && Math.abs(nextX - beanXRef.current) <= 15) {
            caughtThisFrame += 1;
            continue;
          }

          if (nextY < 104) {
            next.push({ ...sprite, x: nextX, y: nextY });
          }
        }

        if (spawnCooldownRef.current <= 0 && next.length < 4) {
          spawnCooldownRef.current = 0.95;
          const id = nextSpriteIdRef.current++;
          const baseX = 16 + ((id * 37) % 68);
          next.push({
            id,
            baseX,
            x: baseX,
            y: -4,
            speedY: 20 + (id % 4) * 3.5,
            swayAmp: 7 + (id % 3) * 3.5,
            swayFreq: 1.8 + (id % 3) * 0.45,
            phase: id * 1.3,
          });
        }

        return next;
      });

      if (caughtThisFrame > 0) {
        for (let i = 0; i < caughtThisFrame; i += 1) {
          onCatchFeather();
        }
        flashCatchPop('+1 Feather!');
      }

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [phase, onCatchFeather, flashCatchPop]);

  const updateBeanFromClientX = useCallback((clientX: number) => {
    const rect = arenaRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setBeanX(Math.max(12, Math.min(88, pct)));
  }, []);

  const handleCatchSpriteTap = useCallback(
    (spriteId: number) => {
      setSprites((prev) => prev.filter((item) => item.id !== spriteId));
      onCatchFeather();
      flashCatchPop('+1 Feather!');
    },
    [onCatchFeather, flashCatchPop],
  );

  const handleCompleteStitch = useCallback(() => {
    setStitches((prev) => {
      const next = Math.min(REQUIRED_STITCHES, prev + 1);
      if (next >= REQUIRED_STITCHES && prev < REQUIRED_STITCHES) {
        onKnitBlanket();
        setPhase('wrapped_ready');
      }
      return next;
    });
    setSwipeProgress(0);
  }, [onKnitBlanket]);

  const handleStitchPointerDown = useCallback((clientX: number) => {
    swipeStartXRef.current = clientX;
    swipeCompletedInDragRef.current = false;
    setSwipeProgress(0.08);
  }, []);

  const handleStitchPointerMove = useCallback(
    (clientX: number) => {
      if (swipeStartXRef.current === null || swipeCompletedInDragRef.current) {
        return;
      }
      const width = stitchTrackRef.current?.getBoundingClientRect().width ?? 260;
      const delta = Math.abs(clientX - swipeStartXRef.current);
      const ratio = Math.min(1, delta / Math.max(90, width * 0.48));
      setSwipeProgress(ratio);
      if (ratio >= 1) {
        swipeCompletedInDragRef.current = true;
        swipeStartXRef.current = null;
        handleCompleteStitch();
      }
    },
    [handleCompleteStitch],
  );

  const handleStitchPointerUp = useCallback(() => {
    swipeStartXRef.current = null;
    swipeCompletedInDragRef.current = false;
    setSwipeProgress(0);
  }, []);

  const featherProgressPct = Math.min(100, Math.round((feathers / REQUIRED_FEATHERS) * 100));
  const stitchDirectionLabel = stitches % 2 === 0 ? 'Swipe right →' : '← Swipe left';

  return (
    <div
      className="modal-backdrop feather-knit-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="feather-knit-title"
    >
      <div className="feather-knit-card">
        <header className="feather-knit-header">
          <div className="feather-knit-title-row">
            <img
              src={resolveAssetUrl(
                phase === 'catch' ? 'assets/icons/feather.png' : 'assets/icons/knitted_blanket.png',
              )}
              alt=""
              aria-hidden="true"
              className="feather-knit-hero-icon"
              width={44}
              height={44}
            />
            <div>
              <p className="dialogue-eyebrow">
                {weather === 'chilly_wind' ? 'CHILLY WIND CRAFT' : 'COZY BLANKET WORKSHOP'}
              </p>
              <h2 id="feather-knit-title" className="feather-knit-title">
                {phase === 'catch'
                  ? 'Feather Catch!'
                  : phase === 'knit'
                    ? 'Knit a Cozy Blanket'
                    : 'Blanket Ready!'}
              </h2>
            </div>
          </div>

          <button
            type="button"
            className="tile-action-close"
            onClick={onClose}
            aria-label="Close Feather Catch and Knit workshop"
          >
            ✕
          </button>
        </header>

        {isCold && (
          <div className="feather-cold-callout" role="status">
            <span>
              🥶 &ldquo;{beanName} cold! {parentTitle} help! Gather feathers to knit a blanket!&rdquo;
            </span>
          </div>
        )}

        <div className="feather-meter-row">
          <div className="feather-meter-label">
            <span>
              Feathers: <strong>{Math.min(feathers, REQUIRED_FEATHERS)}/{REQUIRED_FEATHERS}</strong>
              {feathers > REQUIRED_FEATHERS ? ` (${feathers} total)` : ''}
            </span>
            <span>Blankets: ×{blankets}</span>
          </div>
          <div
            className="dialogue-progress-track"
            role="progressbar"
            aria-label="Feathers gathered for blanket"
            aria-valuenow={Math.min(feathers, REQUIRED_FEATHERS)}
            aria-valuemin={0}
            aria-valuemax={REQUIRED_FEATHERS}
          >
            <div className="dialogue-progress-fill" style={{ width: `${featherProgressPct}%` }} />
          </div>
        </div>

        {phase === 'catch' && (
          <div className="feather-catch-stage-wrap">
            <p className="feather-instruction">
              Drag {beanName} left &amp; right (or tap feathers!) to gather 5 drifting feathers.
            </p>

            <div
              ref={arenaRef}
              className="feather-catch-arena"
              onPointerDown={(e) => updateBeanFromClientX(e.clientX)}
              onPointerMove={(e) => {
                if (e.buttons > 0 || e.pointerType === 'touch') {
                  updateBeanFromClientX(e.clientX);
                }
              }}
              aria-label="Feather catch playfield"
            >
              <div className="feather-wind-gusts" aria-hidden="true" />

              {sprites.map((sprite) => (
                <button
                  key={sprite.id}
                  type="button"
                  className="falling-feather-btn"
                  style={{ left: `${sprite.x}%`, top: `${sprite.y}%` }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    handleCatchSpriteTap(sprite.id);
                  }}
                  aria-label="Catch drifting feather"
                >
                  <img
                    src={resolveAssetUrl('assets/icons/feather.png')}
                    alt=""
                    aria-hidden="true"
                    width={36}
                    height={36}
                  />
                </button>
              ))}

              {catchPop && (
                <div className="feather-catch-pop" role="status" aria-live="polite">
                  {catchPop}
                </div>
              )}

              <div
                className="feather-catcher-bean"
                style={{ left: `${beanX}%` }}
                aria-hidden="true"
              >
                <img
                  src={resolveAssetUrl('assets/icons/larva.png')}
                  alt=""
                  width={54}
                  height={54}
                />
              </div>
            </div>

            <button
              type="button"
              className="dialogue-secondary-btn"
              onClick={() => {
                onCatchFeather();
                flashCatchPop('+1 Feather!');
              }}
            >
              Tap to Catch a Drifting Feather (+1)
            </button>
          </div>
        )}

        {phase === 'knit' && (
          <div className="feather-knit-stage">
            <p className="feather-instruction">
              Trace <strong>{REQUIRED_STITCHES - stitches}</strong> quick stitch{' '}
              {REQUIRED_STITCHES - stitches === 1 ? 'swipe' : 'swipes'} to knit your Cozy Feather
              Blanket!
              {hasFeatherLoom ? ' (🧶 Feather Loom Bonus: +15 XP & +10 JC!)' : ''}
            </p>

            <div className="knit-stitch-dots" aria-label={`Stitches completed: ${stitches} of ${REQUIRED_STITCHES}`}>
              {[0, 1, 2].map((idx) => (
                <span
                  key={idx}
                  className={`knit-stitch-pill${idx < stitches ? ' knit-stitch-pill--done' : ''}`}
                >
                  {idx < stitches ? `Stitch ${idx + 1} ✓` : `Stitch ${idx + 1}`}
                </span>
              ))}
            </div>

            <div
              ref={stitchTrackRef}
              className="knit-swipe-track"
              onPointerDown={(e) => handleStitchPointerDown(e.clientX)}
              onPointerMove={(e) => handleStitchPointerMove(e.clientX)}
              onPointerUp={handleStitchPointerUp}
              onPointerCancel={handleStitchPointerUp}
              role="region"
              aria-label="Blanket knitting swipe track"
            >
              <div
                className="knit-swipe-fill"
                style={{ width: `${Math.round(swipeProgress * 100)}%` }}
              />
              <span className="knit-swipe-label">
                🧶 {stitchDirectionLabel} ({stitches}/{REQUIRED_STITCHES})
              </span>
            </div>

            <button
              type="button"
              className="primary-cta-button"
              onClick={handleCompleteStitch}
            >
              Knit Stitch ({stitches + 1}/{REQUIRED_STITCHES})
            </button>
          </div>
        )}

        {phase === 'wrapped_ready' && (
          <div className="feather-complete-stage">
            <div className="feather-blanket-showcase">
              <img
                src={resolveAssetUrl('assets/icons/knitted_blanket.png')}
                alt="Freshly knitted Cozy Feather Blanket"
                width={88}
                height={88}
              />
            </div>
            <p className="feather-complete-copy">
              Soft, pastel, and 90% cold-resistant for 20 minutes!
              {hasFeatherLoom ? ' Crafted on your Feather Loom!' : ''}
            </p>
            <button
              type="button"
              className="primary-cta-button"
              onClick={() => {
                onWrapBlanket();
                onClose();
              }}
            >
              Wrap {beanName} in Blanket! (+100% Warmth)
            </button>
            <button type="button" className="dialogue-secondary-btn" onClick={onClose}>
              Keep Blanket in Bag
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
