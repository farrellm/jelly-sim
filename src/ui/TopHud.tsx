import { LOW_NEED_THRESHOLD, xpForLevel } from '../sim/constants';
import { isBeanAngry } from '../sim/needs';
import type { JellyBeanEntity, LifeStage, WeatherType } from '../sim/types';
import { getWeatherEffects } from '../sim/weather';
import { resolveAssetUrl } from '../utils/assets';
import { AudioToggle } from './AudioToggle';

export interface TopHudProps {
  bean: JellyBeanEntity;
  jellyCoins: number;
  beanBucks?: number;
  weather?: WeatherType;
  forecast?: WeatherType;
  feathers?: number;
  unlockedRing?: number;
  onResetView: () => void;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  onWeatherTap?: () => void;
  onAngerTap?: () => void;
}

const WEATHER_BADGE_ICONS: Record<WeatherType, string> = {
  sunny: '☀️',
  cozy_rain: '🌧️',
  chilly_wind: '🍃',
};

const STAGE_LABELS: Record<LifeStage, string> = {
  larva: 'Larva',
  sprout: 'Sprout',
  scholar: 'Scholar',
  career: 'Citizen',
  legend: 'Legend',
};

interface NeedGaugeItem {
  key: keyof JellyBeanEntity['needs'];
  label: string;
  shortLabel: string;
  icon: string;
  value: number;
}

function getNeedTone(value: number): 'healthy' | 'warn' | 'urgent' {
  if (value < LOW_NEED_THRESHOLD) return 'urgent';
  if (value < 55) return 'warn';
  return 'healthy';
}

export function TopHud({
  bean,
  jellyCoins,
  beanBucks = 0,
  weather,
  forecast,
  feathers = 0,
  unlockedRing = 0,
  onResetView,
  soundEnabled = true,
  onToggleSound,
  onWeatherTap,
  onAngerTap,
}: TopHudProps) {
  const xpTarget = xpForLevel(bean.level);
  const xpPercent = Math.min(100, Math.max(0, Math.round((bean.xp / xpTarget) * 100)));
  const weatherInfo = weather ? getWeatherEffects(weather) : null;
  const forecastInfo = forecast ? getWeatherEffects(forecast) : null;
  const angryNow = isBeanAngry(bean);
  const roundedAnger = Math.round(bean.anger);
  const showStatusRow =
    Boolean(weather && weatherInfo) ||
    roundedAnger > 0 ||
    bean.blanketRemainingSec > 0 ||
    bean.isInQuietSpace ||
    unlockedRing >= 1;

  const gauges: NeedGaugeItem[] = [
    { key: 'hunger', label: 'Hunger', shortLabel: 'Food', icon: '🍎', value: bean.needs.hunger },
    { key: 'warmth', label: 'Warmth', shortLabel: 'Warm', icon: '🧣', value: bean.needs.warmth },
    {
      key: 'sleep',
      label: 'Sleep',
      shortLabel: bean.isSleeping ? 'Zzz' : 'Sleep',
      icon: bean.isSleeping ? '💤' : '🌙',
      value: bean.needs.sleep,
    },
    { key: 'hygiene', label: 'Hygiene', shortLabel: 'Clean', icon: '🫧', value: bean.needs.hygiene },
    { key: 'mood', label: 'Mood', shortLabel: 'Mood', icon: '😊', value: bean.needs.mood },
  ];

  return (
    <header className="top-hud" aria-label="Jelly Bean status">
      <div className="top-hud-row">
        <div className="hud-pill bean-profile-pill">
          <img
            src={resolveAssetUrl('assets/icons/larva.png')}
            alt=""
            aria-hidden="true"
            className="hud-avatar"
            width={34}
            height={34}
          />
          <div className="bean-meta">
            <div className="bean-meta-top">
              <span className="bean-name">{bean.name}</span>
              <span className="level-badge">Lv.{bean.level}</span>
            </div>
            <div
              className="xp-track"
              role="progressbar"
              aria-label={`Experience: ${bean.xp} of ${xpTarget}`}
              aria-valuenow={bean.xp}
              aria-valuemin={0}
              aria-valuemax={xpTarget}
            >
              <div className="xp-fill" style={{ width: `${xpPercent}%` }} />
            </div>
            <div className="bean-meta-sub">
              <span>{STAGE_LABELS[bean.stage]}</span>
              <span>
                {bean.xp}/{xpTarget} XP
              </span>
            </div>
          </div>
        </div>

        <div className="top-hud-actions">
          <div className="hud-pill currency-group-pill">
            <span className="currency-item currency-item--jc" aria-label={`${jellyCoins} Jelly Coins`}>
              <img
                src={resolveAssetUrl('assets/icons/jelly_coin.png')}
                alt=""
                aria-hidden="true"
                className="currency-icon"
                width={18}
                height={18}
              />
              <span>{jellyCoins}</span>
            </span>
            <span className="currency-divider" aria-hidden="true" />
            <span className="currency-item currency-item--bb" aria-label={`${beanBucks} Bean Bucks`}>
              <img
                src={resolveAssetUrl('assets/icons/bean_buck.png')}
                alt=""
                aria-hidden="true"
                className="currency-icon"
                width={18}
                height={18}
              />
              <span>{beanBucks}</span>
            </span>
          </div>
          {onToggleSound && (
            <AudioToggle enabled={soundEnabled} onToggle={onToggleSound} />
          )}
          <button
            type="button"
            className="hud-pill hud-icon-button"
            onClick={onResetView}
            aria-label="Reset camera view"
            title="Reset camera view"
          >
            <span aria-hidden="true">↺</span>
          </button>
        </div>
      </div>

      <div className="needs-strip" role="group" aria-label="Jelly Bean needs">
        {gauges.map((gauge) => {
          const rounded = Math.round(gauge.value);
          const tone = getNeedTone(gauge.value);
          const isSleepActive = gauge.key === 'sleep' && bean.isSleeping;
          return (
            <div
              key={gauge.key}
              className={`need-gauge need-gauge--${tone}${isSleepActive ? ' need-gauge--sleeping' : ''}`}
              aria-label={`${gauge.label}: ${rounded}%`}
            >
              <div className="need-gauge-head">
                <span className="need-icon" aria-hidden="true">
                  {gauge.icon}
                </span>
                <span className="need-short-label">{gauge.shortLabel}</span>
              </div>
              <div
                className="need-bar-track"
                role="progressbar"
                aria-label={gauge.label}
                aria-valuenow={rounded}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className="need-bar-fill" style={{ width: `${rounded}%` }} />
              </div>
            </div>
          );
        })}
      </div>

      {showStatusRow && (
        <div className="weather-strip-row">
          {weather && weatherInfo && (
            <button
              type="button"
              className={`hud-pill weather-status-pill weather-status-pill--${weather}`}
              onClick={onWeatherTap}
              aria-label={`Current weather: ${weatherInfo.label}${
                forecastInfo ? `. Forecast: ${forecastInfo.label}` : ''
              }`}
            >
              <span aria-hidden="true">{WEATHER_BADGE_ICONS[weather]}</span>
              <strong>{weatherInfo.label}</strong>
              {weather === 'cozy_rain' && <span className="weather-pill-tag">2x Crops</span>}
              {weather === 'chilly_wind' && (
                <span className="weather-pill-tag weather-pill-tag--cold">
                  🪶 {feathers}/5
                </span>
              )}
              {forecast && forecastInfo && (
                <span className="weather-pill-forecast">
                  Next: {WEATHER_BADGE_ICONS[forecast]} {forecastInfo.label}
                </span>
              )}
            </button>
          )}
          {roundedAnger > 0 && (
            <button
              type="button"
              className={`hud-pill anger-status-pill${angryNow ? ' anger-status-pill--angry' : ''}`}
              onClick={onAngerTap}
              aria-label={
                angryNow
                  ? `Angry! Anger at ${roundedAnger}%`
                  : `Anger level: ${roundedAnger}%`
              }
            >
              <span aria-hidden="true">{angryNow ? '💢' : '😤'}</span>
              <span>{angryNow ? `Angry ${roundedAnger}%` : `Anger ${roundedAnger}%`}</span>
            </button>
          )}
          {bean.isInQuietSpace && (
            <span className="hud-pill quiet-space-pill" aria-label="Relaxing in Quiet Space hammock">
              <img
                src={resolveAssetUrl('assets/icons/quiet_space_corner.png')}
                alt=""
                aria-hidden="true"
                className="cost-mini-icon"
                width={16}
                height={16}
              />
              <span>Hammock</span>
            </span>
          )}
          {bean.blanketRemainingSec > 0 && (
            <span
              className="hud-pill blanket-active-pill"
              aria-label={`Cozy blanket active for ${Math.ceil(bean.blanketRemainingSec / 60)} minutes`}
            >
              <img
                src={resolveAssetUrl('assets/icons/knitted_blanket.png')}
                alt=""
                aria-hidden="true"
                className="cost-mini-icon"
                width={16}
                height={16}
              />
              <span>Cozy {Math.ceil(bean.blanketRemainingSec / 60)}m</span>
            </span>
          )}
        </div>
      )}
    </header>
  );
}
