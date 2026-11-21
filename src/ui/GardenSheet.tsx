import {
  CROP_CATALOG,
  FARM_CONFIG,
  getCropDefinition,
  getCropGrowthProgress,
  getCropGrowthStage,
  getCropRemainingSeconds,
  getHamburgerStandSynergy,
  isAppleTreeReady,
  isCropReadyToHarvest,
} from '../sim/farm';
import type { CropId, GameState, WeatherType } from '../sim/types';
import { findBuildingTiles, hasBuilding } from '../sim/village';
import { getWeatherEffects } from '../sim/weather';
import { resolveAssetUrl } from '../utils/assets';

export interface GardenSheetProps {
  state: GameState;
  selectedPad: string | null;
  onPlantCrop: (tileId: string, cropId: CropId) => void;
  onWaterCrop: (tileId: string) => void;
  onHarvestCrop: (tileId: string) => void;
  onHarvestAppleTree: (tileId: string) => void;
  onOpenFeatherKnit: () => void;
  onGoToBuildGarden: () => void;
  onSelectPad?: (tileId: string) => void;
  onClose?: () => void;
}

const WEATHER_ICONS: Record<WeatherType, string> = {
  sunny: '☀️',
  cozy_rain: '🌧️',
  chilly_wind: '🍃',
};

function formatPadShort(padId: string): string {
  const match = /^plot_pad_(\d+)$/.exec(padId);
  return match ? `Pad ${match[1]}` : padId;
}

function formatGrowDuration(seconds: number): string {
  const safe = Math.max(0, Math.ceil(seconds));
  if (safe < 60) {
    return `${safe}s`;
  }
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

/**
 * iPhone bottom-sheet Island Garden manager (PR-13):
 * - Seed selector for all 4 canonical crops (Parsley, Tomatoes, Candy Cane, 100 Jelly Beans)
 * - Live crop growth progress timers, watering, ripe harvesting, and Apple Tree picking
 * - Fun transcript stat counter ("Checked garden X times today!")
 * - Quick entry to Feather Catch & Blanket Knitting when Chilly Wind blows
 */
export function GardenSheet({
  state,
  selectedPad,
  onPlantCrop,
  onWaterCrop,
  onHarvestCrop,
  onHarvestAppleTree,
  onOpenFeatherKnit,
  onGoToBuildGarden,
  onSelectPad,
  onClose,
}: GardenSheetProps) {
  const weather = state.weather.current;
  const weatherInfo = getWeatherEffects(weather);
  const forecastInfo = getWeatherEffects(state.weather.forecast);
  const isRaining = weather === 'cozy_rain';

  const gardenPlots = findBuildingTiles(state, 'garden_plot');
  const appleTrees = findBuildingTiles(state, 'apple_tree');
  const emptyPlots = gardenPlots.filter((tile) => tile.crop === null);
  const targetEmptyPlot =
    emptyPlots.find((tile) => tile.id === selectedPad) ?? emptyPlots[0] ?? null;

  const hasStand = hasBuilding(state, 'hamburger_stand');
  const hasLoom = hasBuilding(state, 'feather_loom');
  const standSynergy = getHamburgerStandSynergy(state);
  const checkIns = state.quests.counters.gardenCheckIns;
  const feathers = state.inventory.feathers;
  const blankets = state.inventory.blankets;
  const readyToKnit = feathers >= FARM_CONFIG.feathersPerBlanket;

  return (
    <section className="garden-sheet" aria-label="Island Garden">
      <div className="build-sheet-handle" aria-hidden="true" />

      <header className="build-sheet-header">
        <div className="build-sheet-title-wrap">
          <h2 className="build-sheet-title">Island Garden</h2>
          <span className="garden-checkin-stat">
            Checked garden {checkIns} {checkIns === 1 ? 'time' : 'times'} today!
            {checkIns >= 12 ? ' 🏆' : ''}
          </span>
        </div>

        <div className="build-sheet-balances">
          <span
            className={`weather-chip weather-chip--${weather}`}
            aria-label={`Weather: ${weatherInfo.label}. Next: ${forecastInfo.label}`}
          >
            <span aria-hidden="true">{WEATHER_ICONS[weather]}</span>
            <span>{weatherInfo.label}</span>
            {isRaining && <span className="weather-chip-boost">2x</span>}
          </span>
          {onClose && (
            <button
              type="button"
              className="build-sheet-close"
              onClick={onClose}
              aria-label="Close garden sheet"
            >
              ✕
            </button>
          )}
        </div>
      </header>

      <div className="garden-sheet-scroll">
        {/* Weather + Feather Blanket Crafting Strip */}
        <div
          className={`garden-weather-banner garden-weather-banner--${weather}`}
          role="status"
          aria-live="polite"
        >
          <div className="garden-weather-copy">
            <strong>
              {WEATHER_ICONS[weather]} {weatherInfo.label}
              <span className="garden-forecast-inline">
                {' '}
                • Next: {WEATHER_ICONS[state.weather.forecast]} {forecastInfo.label}
              </span>
            </strong>
            <span>{weatherInfo.description}</span>
          </div>

          <button
            type="button"
            className={`garden-knit-btn${readyToKnit ? ' garden-knit-btn--ready' : ''}`}
            onClick={onOpenFeatherKnit}
            aria-label={
              readyToKnit
                ? `Knit Blanket with ${feathers} Feathers`
                : `Catch Feathers and Knit Blanket (${feathers} of ${FARM_CONFIG.feathersPerBlanket})`
            }
          >
            <img
              src={resolveAssetUrl(
                readyToKnit ? 'assets/icons/knitted_blanket.png' : 'assets/icons/feather.png',
              )}
              alt=""
              aria-hidden="true"
              className="cost-mini-icon"
              width={18}
              height={18}
            />
            <span>
              {readyToKnit
                ? 'Knit Blanket!'
                : `Feathers ${feathers}/${FARM_CONFIG.feathersPerBlanket}`}
            </span>
          </button>
        </div>

        {/* Pantry & Hamburger Stand Synergy Summary */}
        {(hasStand ||
          state.inventory.parsley > 0 ||
          state.inventory.tomatoes > 0 ||
          state.inventory.candyCanes > 0 ||
          blankets > 0) && (
          <div className="garden-pantry-row" aria-label="Harvest pantry">
            <span className="pantry-pill">🌿 Parsley ×{state.inventory.parsley}</span>
            <span className="pantry-pill">🍅 Tomatoes ×{state.inventory.tomatoes}</span>
            <span className="pantry-pill">🍬 Candy Canes ×{state.inventory.candyCanes}</span>
            {blankets > 0 && <span className="pantry-pill">🧣 Blankets ×{blankets}</span>}
            {hasStand && (
              <span className="pantry-pill pantry-pill--synergy">
                🍔 Stand {Math.round(standSynergy.effectiveRatePerMin)} JC/min (
                {standSynergy.multiplier}x)
              </span>
            )}
            {hasLoom && <span className="pantry-pill pantry-pill--loom">🧶 Loom Bonus Active</span>}
          </div>
        )}

        {/* Active Garden Plots & Apple Trees */}
        <div className="garden-section">
          <div className="garden-section-head">
            <span className="garden-section-title">
              Your Plots ({gardenPlots.length})
              {appleTrees.length > 0 ? ` • Trees (${appleTrees.length})` : ''}
            </span>
            {targetEmptyPlot && (
              <span className="garden-target-hint">
                Planting into {formatPadShort(targetEmptyPlot.id)}
              </span>
            )}
          </div>

          {gardenPlots.length === 0 && appleTrees.length === 0 ? (
            <div className="garden-empty-card">
              <img
                src={resolveAssetUrl('assets/icons/garden_plot.png')}
                alt=""
                aria-hidden="true"
                className="build-card-icon"
                width={42}
                height={42}
              />
              <div className="garden-empty-copy">
                <strong>Plant your first Garden Plot!</strong>
                <span>Build a Garden Plot (30 JC) to grow Parsley, Tomatoes &amp; 100 Jelly Beans.</span>
              </div>
              <button
                type="button"
                className="build-action-btn"
                onClick={onGoToBuildGarden}
              >
                Build (30 JC)
              </button>
            </div>
          ) : (
            <div className="garden-plots-list" role="list">
              {gardenPlots.map((tile) => {
                const crop = tile.crop;
                if (!crop) {
                  const isTarget = targetEmptyPlot?.id === tile.id;
                  return (
                    <div
                      key={tile.id}
                      role="listitem"
                      className={`garden-plot-row${isTarget ? ' garden-plot-row--selected' : ''}`}
                    >
                      <img
                        src={resolveAssetUrl('assets/icons/garden_plot.png')}
                        alt=""
                        aria-hidden="true"
                        className="garden-row-icon"
                        width={36}
                        height={36}
                      />
                      <div className="garden-row-body">
                        <strong className="garden-row-name">
                          Garden Plot ({formatPadShort(tile.id)})
                        </strong>
                        <span className="garden-row-sub">Empty soil — pick a seed below!</span>
                      </div>
                      <button
                        type="button"
                        className={`garden-mini-btn${isTarget ? ' garden-mini-btn--active' : ''}`}
                        onClick={() => onSelectPad?.(tile.id)}
                      >
                        {isTarget ? 'Selected ✓' : 'Select'}
                      </button>
                    </div>
                  );
                }

                const def = getCropDefinition(crop.cropId);
                const progressPct = Math.round(getCropGrowthProgress(crop) * 100);
                const stage = getCropGrowthStage(crop);
                const ripe = isCropReadyToHarvest(crop);
                const remainingSec = getCropRemainingSeconds(crop, weather);

                return (
                  <div
                    key={tile.id}
                    role="listitem"
                    className={`garden-plot-row${ripe ? ' garden-plot-row--ripe' : ''}`}
                  >
                    <img
                      src={resolveAssetUrl(def?.iconPath ?? 'assets/icons/garden_plot.png')}
                      alt=""
                      aria-hidden="true"
                      className="garden-row-icon"
                      width={36}
                      height={36}
                    />
                    <div className="garden-row-body">
                      <div className="garden-row-head">
                        <strong className="garden-row-name">
                          {def?.name ?? crop.cropId} ({formatPadShort(tile.id)})
                        </strong>
                        <span className={`crop-stage-chip crop-stage-chip--${stage}`}>
                          {ripe ? 'Ripe!' : stage === 'mid' ? 'Growing' : 'Sprout'}
                        </span>
                      </div>
                      <div
                        className="garden-progress-track"
                        role="progressbar"
                        aria-label={`${def?.name ?? crop.cropId} growth progress`}
                        aria-valuenow={progressPct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div
                          className={`garden-progress-fill${ripe ? ' garden-progress-fill--ripe' : ''}`}
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                      <span className="garden-row-sub">
                        {ripe
                          ? def?.id === 'hundred_beans'
                            ? 'Ready! Bursts 100 mini jelly beans!'
                            : `Ready to harvest (+${def?.harvestCoins ?? 0} JC)`
                          : `${formatGrowDuration(remainingSec)} left${
                              isRaining ? ' • 🌧️ 2x Rain' : crop.watered ? ' • 💧 Watered' : ''
                            }`}
                      </span>
                    </div>

                    {ripe ? (
                      <button
                        type="button"
                        className="garden-mini-btn garden-mini-btn--harvest"
                        onClick={() => onHarvestCrop(tile.id)}
                        aria-label={`Harvest ${def?.name ?? crop.cropId} on ${formatPadShort(tile.id)}`}
                      >
                        {def?.id === 'hundred_beans' ? 'Burst 100!' : 'Harvest'}
                      </button>
                    ) : !crop.watered && !isRaining ? (
                      <button
                        type="button"
                        className="garden-mini-btn garden-mini-btn--water"
                        onClick={() => onWaterCrop(tile.id)}
                        aria-label={`Water ${def?.name ?? crop.cropId} on ${formatPadShort(tile.id)}`}
                      >
                        💧 Water
                      </button>
                    ) : (
                      <span className="garden-growing-tag">
                        {isRaining ? '🌧️ 2x' : '💧 1.25x'}
                      </span>
                    )}
                  </div>
                );
              })}

              {appleTrees.map((tile) => {
                const ready = isAppleTreeReady(tile);
                const regrowSec = Math.ceil(
                  (tile.appleRegrowSec ?? 0) / (isRaining ? FARM_CONFIG.cozyRainGrowthMultiplier : 1),
                );
                return (
                  <div
                    key={tile.id}
                    role="listitem"
                    className={`garden-plot-row${ready ? ' garden-plot-row--ripe' : ''}`}
                  >
                    <img
                      src={resolveAssetUrl('assets/icons/apple_tree.png')}
                      alt=""
                      aria-hidden="true"
                      className="garden-row-icon"
                      width={36}
                      height={36}
                    />
                    <div className="garden-row-body">
                      <strong className="garden-row-name">
                        Apple Tree ({formatPadShort(tile.id)})
                      </strong>
                      <span className="garden-row-sub">
                        {ready
                          ? '3 crisp Apples ready to pick!'
                          : `Regrowing 3 Apples (${formatGrowDuration(regrowSec)} left)`}
                      </span>
                    </div>
                    <button
                      type="button"
                      className={`garden-mini-btn${ready ? ' garden-mini-btn--harvest' : ''}`}
                      disabled={!ready}
                      onClick={() => onHarvestAppleTree(tile.id)}
                      aria-label={`Pick 3 Apples from ${formatPadShort(tile.id)}`}
                    >
                      {ready ? '🍎 Pick ×3' : `${regrowSec}s`}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Seed Selector Catalog */}
        <div className="garden-section">
          <div className="garden-section-head">
            <span className="garden-section-title">Seed Shop</span>
            <span className="sheet-balance-pill sheet-balance-pill--jc">
              <img
                src={resolveAssetUrl('assets/icons/jelly_coin.png')}
                alt=""
                aria-hidden="true"
                className="cost-mini-icon"
                width={14}
                height={14}
              />
              <span>{state.currencies.jellyCoins} JC</span>
            </span>
          </div>

          <div className="seed-grid" role="list" aria-label="Garden seeds">
            {CROP_CATALOG.map((crop) => {
              const canAffordSeed = state.currencies.jellyCoins >= crop.seedCost;
              const canPlantNow = targetEmptyPlot !== null && canAffordSeed;
              const effectiveTime = isRaining ? crop.growTimeSec / 2 : crop.growTimeSec;

              let btnLabel = 'Plant';
              if (!targetEmptyPlot) {
                btnLabel = gardenPlots.length === 0 ? 'Need Plot' : 'Plots Full';
              } else if (!canAffordSeed) {
                btnLabel = 'Need JC';
              }

              return (
                <article
                  key={crop.id}
                  role="listitem"
                  className={`seed-card${crop.id === 'hundred_beans' ? ' seed-card--legendary' : ''}`}
                >
                  <div className="seed-card-top">
                    <img
                      src={resolveAssetUrl(crop.iconPath)}
                      alt=""
                      aria-hidden="true"
                      className="seed-card-icon"
                      width={38}
                      height={38}
                    />
                    <div className="seed-card-meta">
                      <strong className="seed-card-name">{crop.name}</strong>
                      <span className="seed-card-timing">
                        ⏱ {formatGrowDuration(effectiveTime)}
                        {isRaining ? ' (2x)' : ''} • +{crop.harvestCoins} JC
                      </span>
                    </div>
                  </div>
                  <p className="seed-card-desc">{crop.shortDesc}</p>
                  <button
                    type="button"
                    className="seed-plant-btn"
                    disabled={!canPlantNow}
                    onClick={() => {
                      if (targetEmptyPlot) {
                        onPlantCrop(targetEmptyPlot.id, crop.id);
                      }
                    }}
                    aria-label={`Plant ${crop.name} for ${crop.seedCost} Jelly Coins`}
                  >
                    <span>{btnLabel}</span>
                    <span className="seed-cost-chip">{crop.seedCost} JC</span>
                  </button>
                </article>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
