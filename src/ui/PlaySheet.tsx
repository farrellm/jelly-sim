import { ANGER_CONFIG } from '../sim/constants';
import { getActiveBean } from '../sim/engine';
import { FARM_CONFIG } from '../sim/farm';
import {
  GUMDROP_CONFIG,
  getGumdropColorForFlavor,
  getGumdropColorVisual,
} from '../sim/minigames';
import type { GameState } from '../sim/types';
import { resolveAssetUrl } from '../utils/assets';

export interface PlaySheetProps {
  state: GameState;
  onLaunchGumdrop: () => void;
  onLaunchFeatherKnit: () => void;
  onClose?: () => void;
}

/**
 * One-thumb iPhone Play Hub bottom sheet (PR-16):
 * Launches the 45-second Gumdrop Challenge (primary Bean Bucks earner)
 * and Feather Catch & Knit workshop, with live stats & high-score tracking.
 */
export function PlaySheet({
  state,
  onLaunchGumdrop,
  onLaunchFeatherKnit,
  onClose,
}: PlaySheetProps) {
  const activeBean = getActiveBean(state);
  const targetColor = getGumdropColorForFlavor(activeBean.flavorId);
  const colorVisual = getGumdropColorVisual(targetColor);
  const gumdropStats = state.minigames.gumdrop;
  const missingSpaceBucks =
    state.island.unlockedRing === 0
      ? Math.max(0, ANGER_CONFIG.giveItSpaceCostBB - state.currencies.beanBucks)
      : 0;

  return (
    <section className="play-sheet" aria-label="Island Mini-Games">
      <div className="build-sheet-handle" aria-hidden="true" />
      <header className="build-sheet-header">
        <div>
          <h2 className="build-sheet-title">Mini-Games &amp; Challenges</h2>
          <span className="play-sheet-sub">
            {missingSpaceBucks > 0
              ? `Earn ${missingSpaceBucks} more BB to Give ${activeBean.name} Space!`
              : 'Earn Bean Bucks, Jelly Coins & XP with one thumb!'}
          </span>
        </div>

        <div className="build-sheet-balances">
          <span className="currency-chip currency-chip--buck">
            <img
              src={resolveAssetUrl('assets/icons/bean_buck.png')}
              alt=""
              aria-hidden="true"
              className="cost-mini-icon"
              width={16}
              height={16}
            />
            <span>{state.currencies.beanBucks} BB</span>
          </span>
          {onClose && (
            <button
              type="button"
              className="tile-action-close"
              onClick={onClose}
              aria-label="Close Mini-Games sheet"
            >
              ✕
            </button>
          )}
        </div>
      </header>

      <div className="play-sheet-scroll">
        <article className="play-hero-card">
          <div className="play-hero-top">
            <div className="play-hero-icon-wrap">
              <img
                src={resolveAssetUrl('assets/icons/gumdrop.png')}
                alt=""
                aria-hidden="true"
                className="play-hero-icon"
                width={52}
                height={52}
              />
            </div>
            <div className="play-hero-copy">
              <div className="play-hero-title-row">
                <strong className="play-hero-title">Gumdrop Challenge</strong>
                <span className="play-duration-pill">{GUMDROP_CONFIG.durationSec}s</span>
              </div>
              <p className="play-hero-desc">
                Tap or swipe 3 lanes to bounce{' '}
                <strong style={{ color: colorVisual.border }}>{colorVisual.label}</strong> gumdrops,
                chain combos, and dodge Sour Bombs!
              </p>
            </div>
          </div>

          <div className="play-reward-strip">
            <span className="play-reward-pill play-reward-pill--buck">
              <img
                src={resolveAssetUrl('assets/icons/bean_buck.png')}
                alt=""
                aria-hidden="true"
                width={15}
                height={15}
              />
              <span>
                {GUMDROP_CONFIG.minBeanBucks}–{GUMDROP_CONFIG.maxBeanBucks} BB
              </span>
            </span>
            <span className="play-reward-pill play-reward-pill--coin">
              <img
                src={resolveAssetUrl('assets/icons/jelly_coin.png')}
                alt=""
                aria-hidden="true"
                width={15}
                height={15}
              />
              <span>
                {GUMDROP_CONFIG.minJellyCoins}–{GUMDROP_CONFIG.maxJellyCoins} JC
              </span>
            </span>
            <span className="play-reward-pill play-reward-pill--xp">
              +{GUMDROP_CONFIG.minXp}–{GUMDROP_CONFIG.maxXp} XP
            </span>
          </div>

          <div className="play-stats-row" aria-label="Gumdrop Challenge records">
            <div className="play-stat-box">
              <span className="play-stat-label">Best Score</span>
              <strong className="play-stat-val">{gumdropStats.highScore}</strong>
            </div>
            <div className="play-stat-box">
              <span className="play-stat-label">Best Combo</span>
              <strong className="play-stat-val">×{gumdropStats.bestCombo}</strong>
            </div>
            <div className="play-stat-box">
              <span className="play-stat-label">Runs</span>
              <strong className="play-stat-val">{gumdropStats.runsCompleted}</strong>
            </div>
          </div>

          <button
            type="button"
            className="primary-cta-button play-launch-cta"
            onClick={onLaunchGumdrop}
          >
            Play Gumdrop Challenge!
          </button>
        </article>

        <article className="play-secondary-card">
          <img
            src={resolveAssetUrl('assets/icons/feather.png')}
            alt=""
            aria-hidden="true"
            className="play-secondary-icon"
            width={38}
            height={38}
          />
          <div className="play-secondary-copy">
            <strong>Feather Catch &amp; Knit</strong>
            <span>
              Feathers: {state.inventory.feathers}/{FARM_CONFIG.feathersPerBlanket} • Blankets: ×
              {state.inventory.blankets}
            </span>
          </div>
          <button
            type="button"
            className="garden-mini-btn garden-mini-btn--water"
            onClick={onLaunchFeatherKnit}
          >
            Play
          </button>
        </article>

        <article className="play-secondary-card play-secondary-card--locked">
          <span className="play-locked-emoji" aria-hidden="true">
            🏰
          </span>
          <div className="play-secondary-copy">
            <strong>Candy Castle Escape</strong>
            <span>Battle the Watermelon Witch — unlocks in Milestone 6!</span>
          </div>
          <span className="play-soon-pill">Soon</span>
        </article>
      </div>
    </section>
  );
}
