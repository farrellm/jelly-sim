import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { AudioEngine, type SfxName } from '../audio/AudioEngine';
import type { MusicMood } from '../audio/MusicSequencer';
import { mapSpeechCueToBark } from '../audio/VoiceSynth';
import type { ProjectedBubblePosition } from '../render/BeanView';
import type { ProjectedFloatingPopup } from '../render/IslandView';
import type { ProjectedNpcIndicator } from '../render/NpcView';
import type { SceneManager } from '../render/SceneManager';
import { ANGER_CONFIG, LOW_NEED_THRESHOLD } from '../sim/constants';
import { getActiveBean } from '../sim/engine';
import {
  FARM_CONFIG,
  getCropDefinition,
  getCropRemainingSeconds,
  isAppleTreeReady,
  isCropReadyToHarvest,
} from '../sim/farm';
import {
  getBeanSpeechCue,
  getDiggableTileIds,
  hasQuietSpaceCorner,
  isBeanAngry,
} from '../sim/needs';
import {
  getActiveMainQuestView,
  getActiveRadiantTaskView,
  getReadyToClaimQuest,
} from '../sim/quests';
import { GameStore } from '../sim/store';
import type {
  BeanMoodCueType,
  BuildingType,
  CropId,
  OfflineCatchUpSummary,
  SimEvent,
} from '../sim/types';
import {
  canAfford,
  getBuildingDefinition,
  getEmptyBuildTileIds,
  getHamburgerStandRatePerMin,
  getHouseUpgradeTier,
  hasBuilding,
} from '../sim/village';
import { resolveAssetUrl } from '../utils/assets';
import { AudioToggle } from './AudioToggle';
import { BottomDock, type DockTab } from './BottomDock';
import { BuildSheet } from './BuildSheet';
import { CanvasViewport } from './CanvasViewport';
import { DialogueModal, type ClaimedRewardSummary } from './DialogueModal';
import { FeatherKnitOverlay } from './FeatherKnitOverlay';
import { GardenSheet } from './GardenSheet';
import {
  GumdropChallengeModal,
  type GumdropChallengeResultPayload,
} from './GumdropChallengeModal';
import { OnboardingModal } from './OnboardingModal';
import { PlaySheet } from './PlaySheet';
import { TopHud } from './TopHud';

interface ReactionBubble {
  message: string;
  tone: 'happy' | 'sleep' | 'levelup';
  expiresAtMs: number;
}

interface RewardToast {
  id: number;
  message: string;
  accent: 'default' | 'levelup';
}

function formatPadLabel(padName: string, building: BuildingType | null): string {
  if (building === 'starter_house') return 'Starter House';
  if (building === 'toilet') return 'Toilet';
  if (building === 'hamburger_stand') return 'Hamburger Stand';
  if (building === 'garden_plot') return 'Garden Plot';
  if (building === 'apple_tree') return 'Apple Tree';
  if (building === 'feather_loom') return 'Feather Loom';
  if (building === 'quiet_space_corner') return 'Quiet Space Corner';
  const match = /^plot_pad_(\d+)$/.exec(padName);
  return match ? `Plot Pad ${match[1]}` : padName;
}

function formatAwayDuration(seconds: number): string {
  const mins = Math.round(seconds / 60);
  if (mins < 60) {
    return `${Math.max(1, mins)}m`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
}

function getSpeechBubbleTone(
  cue: BeanMoodCueType | null,
  reaction: ReactionBubble | null,
  isSleeping: boolean,
): string {
  if (reaction) {
    return `speech-bubble--${reaction.tone}`;
  }
  if (cue) {
    return `speech-bubble--${cue}`;
  }
  if (isSleeping) {
    return 'speech-bubble--sleep';
  }
  return 'speech-bubble--happy';
}

export function App() {
  const [store] = useState(() => new GameStore());
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const offlineSummary: OfflineCatchUpSummary | null = useSyncExternalStore(
    store.subscribe,
    store.getLastOfflineSummary,
    store.getLastOfflineSummary,
  );

  const [activeTab, setActiveTab] = useState<DockTab>('care');
  const [selectedPad, setSelectedPad] = useState<string | null>(null);
  const [placementBuilding, setPlacementBuilding] = useState<BuildingType | null>(null);
  const [dialogueOpen, setDialogueOpen] = useState(false);
  const [featherKnitOpen, setFeatherKnitOpen] = useState(false);
  const [gumdropOpen, setGumdropOpen] = useState(false);
  const [justClaimed, setJustClaimed] = useState<ClaimedRewardSummary | null>(null);
  const [reaction, setReaction] = useState<ReactionBubble | null>(null);
  const [rewardToast, setRewardToast] = useState<RewardToast | null>(null);

  const sceneManagerRef = useRef<SceneManager | null>(null);
  const audioEngineRef = useRef<AudioEngine | null>(null);
  const speechBubbleRef = useRef<HTMLDivElement | null>(null);
  const knockIndicatorRef = useRef<HTMLButtonElement | null>(null);
  const floatingPopupLayerRef = useRef<HTMLDivElement | null>(null);
  const popupNodesRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const placementBuildingRef = useRef<BuildingType | null>(null);
  const selectedPadRef = useRef<string | null>(null);
  const reactionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastSeqRef = useRef(0);
  const lastSpokenCueRef = useRef<string | null>(null);

  placementBuildingRef.current = placementBuilding;
  selectedPadRef.current = selectedPad;

  const activeBean = getActiveBean(state);
  const hasToiletBuilt = hasBuilding(state, 'toilet');

  const showReaction = useCallback(
    (message: string, tone: ReactionBubble['tone'], durationMs = 2200) => {
      if (reactionTimerRef.current !== null) {
        clearTimeout(reactionTimerRef.current);
      }
      setReaction({ message, tone, expiresAtMs: Date.now() + durationMs });
      reactionTimerRef.current = setTimeout(() => {
        setReaction(null);
        reactionTimerRef.current = null;
      }, durationMs);
    },
    [],
  );

  const showToast = useCallback(
    (message: string, accent: RewardToast['accent'] = 'default', durationMs = 2100) => {
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
      }
      toastSeqRef.current += 1;
      setRewardToast({ id: toastSeqRef.current, message, accent });
      toastTimerRef.current = setTimeout(() => {
        setRewardToast(null);
        toastTimerRef.current = null;
      }, durationMs);
    },
    [],
  );

  useEffect(() => {
    const audio = new AudioEngine({
      enabled: store.getState().settings.soundEnabled,
    });
    audio.attachLifecycle();
    audioEngineRef.current = audio;

    const detachLifecycle = store.attachLifecycle({ intervalMs: 15000 });
    void store.hydrateFromBackup();

    const unsubscribeEvents = store.subscribeEvents((events: readonly SimEvent[]) => {
      for (const event of events) {
        switch (event.type) {
          case 'ONBOARDING_COMPLETED':
            sceneManagerRef.current?.triggerHappyBounce();
            sceneManagerRef.current?.triggerDrBubblegumKnock();
            showReaction(`Hi ${event.parentTitle}!`, 'happy', 2600);
            void audio.unlock().then((ok) => {
              if (ok) {
                audio.playSfx('knock');
                audio.playVoiceBark('jelly_bean');
              }
            });
            break;
          case 'FED_APPLE':
            sceneManagerRef.current?.triggerFeedApple();
            showReaction('Yum! Crunchy apple!', 'happy', 2000);
            showToast(`+${event.xpGained} XP • +${event.coinsGained} JC`);
            audio.playSfx('feed');
            audio.playVoiceBark('happy');
            break;
          case 'BOUGHT_APPLES':
            showToast(`Bought ${event.quantity} Apple (-${event.coinsSpent} JC)`);
            audio.playSfx('coin');
            break;
          case 'SLEEP_CHANGED':
            if (event.isSleeping) {
              showReaction('Zzz... sleep, sleep...', 'sleep', 2400);
              audio.playSfx('sleep');
              audio.playVoiceBark('sleepy');
            } else {
              sceneManagerRef.current?.triggerHappyBounce();
              showReaction('Good morning!', 'happy', 1800);
              audio.playSfx('wake');
              audio.playVoiceBark('jelly_bean');
            }
            break;
          case 'WARMED_BY_HEARTH':
            sceneManagerRef.current?.triggerHappyBounce();
            showReaction('So toasty & warm!', 'happy', 2000);
            showToast(`+${event.xpGained} XP`);
            audio.playSfx('warm');
            audio.playVoiceBark('happy');
            break;
          case 'BLANKET_EQUIPPED':
            sceneManagerRef.current?.triggerHappyBounce();
            showReaction('So warm & cozy!', 'happy', 2400);
            showToast('Wrapped in Cozy Blanket! (+100% Warmth)');
            audio.playSfx('warm');
            audio.playVoiceBark('happy');
            break;
          case 'SPONGE_BATH_DONE':
            sceneManagerRef.current?.triggerHappyBounce();
            showReaction('Squeaky clean!', 'happy', 1900);
            showToast(`+${event.xpGained} XP • +${event.coinsGained} JC`);
            audio.playSfx('wash');
            audio.playVoiceBark('happy');
            break;
          case 'TOILET_USED':
            sceneManagerRef.current?.triggerHappyBounce();
            sceneManagerRef.current?.triggerToiletFlush(event.tileId);
            sceneManagerRef.current?.spawnTilePopup(
              event.tileId,
              `+${event.coinsGained} JC`,
              'coin',
            );
            showReaction('All clean! Flush!', 'happy', 2100);
            showToast(`100% Clean! +${event.xpGained} XP • +${event.coinsGained} JC`);
            audio.playSfx('flush');
            audio.playVoiceBark('happy');
            break;
          case 'BUILDING_PLACED': {
            const def = getBuildingDefinition(event.buildingType);
            const name = def?.name ?? event.buildingType;
            sceneManagerRef.current?.triggerHappyBounce();
            sceneManagerRef.current?.spawnTilePopup(
              event.tileId,
              `+${event.xpGained} XP`,
              'xp',
            );
            showReaction(`Yay! New ${name}!`, 'happy', 2400);
            showToast(`Built ${name}! (+${event.xpGained} XP)`);
            audio.playSfx('wake');
            audio.playVoiceBark('happy');
            break;
          }
          case 'HOUSE_UPGRADED':
            sceneManagerRef.current?.triggerHappyBounce();
            sceneManagerRef.current?.spawnTilePopup(
              event.tileId,
              `Tier ${event.newTier}!`,
              'xp',
            );
            showReaction(`Cozy Tier ${event.newTier} House!`, 'levelup', 2400);
            showToast(`House upgraded to Tier ${event.newTier}!`, 'levelup', 2400);
            audio.playSfx('level_up');
            audio.playVoiceBark('happy');
            break;
          case 'STAND_INCOME_COLLECTED':
            sceneManagerRef.current?.spawnTilePopup(
              event.tileId,
              `+${event.coinsCollected} JC`,
              'coin',
            );
            showToast(`Collected +${event.coinsCollected} JC from Burger Stand!`);
            audio.playSfx('coin');
            break;
          case 'BURGER_EATEN':
            sceneManagerRef.current?.triggerHappyBounce();
            sceneManagerRef.current?.spawnTilePopup(event.tileId, 'Yum! +80 Food', 'burger');
            showReaction('Mmm! Best burger ever!', 'happy', 2200);
            showToast(`Free Burger! +${event.xpGained} XP`);
            audio.playSfx('feed');
            audio.playVoiceBark('happy');
            break;
          case 'CROP_PLANTED': {
            const cropDef = getCropDefinition(event.cropId);
            sceneManagerRef.current?.triggerTileSparkle(event.tileId, '#7ce88c', 8);
            showToast(
              `Planted ${cropDef?.name ?? event.cropId}!${
                event.autoWatered ? ' (🌧️ Auto-watered 2x!)' : ''
              }`,
            );
            audio.playSfx('tap');
            break;
          }
          case 'CROP_WATERED': {
            const cropDef = getCropDefinition(event.cropId);
            sceneManagerRef.current?.triggerTileSparkle(event.tileId, '#5ec8ff', 10);
            sceneManagerRef.current?.spawnTilePopup(event.tileId, '💧 1.25x', 'crop');
            showToast(`Watered ${cropDef?.name ?? event.cropId}! (+${event.xpGained} XP)`);
            audio.playSfx('water');
            break;
          }
          case 'CROP_HARVESTED': {
            const cropDef = getCropDefinition(event.cropId);
            sceneManagerRef.current?.spawnTilePopup(
              event.tileId,
              `+${event.coinsGained} JC`,
              'coin',
            );
            if (event.miniBeanBurstCount > 0) {
              sceneManagerRef.current?.triggerHundredBeanBurst(
                event.tileId,
                event.miniBeanBurstCount,
              );
              sceneManagerRef.current?.triggerHappyBounce();
              showReaction('100 JELLY BEANS!!', 'levelup', 2800);
              showToast(
                `100 Jelly Beans Burst! +${event.coinsGained} JC • +${event.xpGained} XP`,
                'levelup',
                2800,
              );
              audio.playSfx('bean_burst');
              audio.playVoiceBark('level_up');
            } else {
              sceneManagerRef.current?.triggerTileSparkle(event.tileId, '#ffd43b', 12);
              showToast(
                `Harvested ${cropDef?.name ?? event.cropId}! +${event.coinsGained} JC • +${event.xpGained} XP`,
              );
              audio.playSfx('harvest');
            }
            break;
          }
          case 'APPLE_TREE_HARVESTED':
            sceneManagerRef.current?.triggerTileSparkle(event.tileId, '#ff6b6b', 10);
            sceneManagerRef.current?.spawnTilePopup(
              event.tileId,
              `+${event.applesGained} Apples`,
              'crop',
            );
            showReaction('Fresh tree apples!', 'happy', 2000);
            showToast(`Picked +${event.applesGained} Apples! (+${event.xpGained} XP)`);
            audio.playSfx('harvest');
            break;
          case 'VILLAGER_SPROUTED':
            sceneManagerRef.current?.triggerHappyBounce();
            showReaction(`Welcome, ${event.beanName}!`, 'levelup', 2800);
            showToast(`A new Jelly Bean sprouted: ${event.beanName}!`, 'levelup', 2900);
            audio.playSfx('level_up');
            audio.playVoiceBark('level_up');
            break;
          case 'FEATHER_COLLECTED':
            showToast(
              `Feather caught! (${event.totalFeathers}/${FARM_CONFIG.feathersPerBlanket})`,
            );
            audio.playSfx('feather');
            break;
          case 'BLANKET_KNITTED':
            sceneManagerRef.current?.triggerLoomWeave();
            sceneManagerRef.current?.triggerHappyBounce();
            showReaction('Cozy feather blanket!', 'happy', 2400);
            showToast(
              `Knitted Cozy Blanket! +${event.xpGained} XP${
                event.coinsGained > 0 ? ` • +${event.coinsGained} JC` : ''
              }`,
              'levelup',
              2600,
            );
            audio.playSfx('knit');
            audio.playVoiceBark('happy');
            break;
          case 'WEATHER_CHANGED':
            showToast(
              event.current === 'cozy_rain'
                ? "It's raining in your Jelly Bean village — so cozy! (2x crops!)"
                : event.current === 'chilly_wind'
                  ? 'Chilly Wind! Gather 5 Feathers to knit a Blanket!'
                  : 'Warm sunshine returned to the island!',
            );
            break;
          case 'BEAN_PETTED':
            sceneManagerRef.current?.triggerHappyBounce();
            showReaction('Hehe! Happy bean!', 'happy', 1800);
            showToast(`+${event.xpGained} XP • +${event.coinsGained} JC`);
            audio.playSfx('pet');
            audio.playVoiceBark('happy');
            break;
          case 'DR_BUBBLEGUM_KNOCKED':
            sceneManagerRef.current?.triggerDrBubblegumKnock();
            if (event.reason === 'welcome') {
              setJustClaimed(null);
              setDialogueOpen(true);
            } else {
              audio.playSfx('knock');
              showToast(`*KNOCK KNOCK* Dr. Bubblegum: ${event.questTitle}!`, 'levelup', 2800);
            }
            break;
          case 'QUEST_COMPLETED':
            sceneManagerRef.current?.triggerHappyBounce();
            sceneManagerRef.current?.spawnTilePopup('plot_pad_0', `+${event.coinsGained} JC`, 'coin');
            if (event.bucksGained > 0) {
              sceneManagerRef.current?.spawnTilePopup(
                'plot_pad_0',
                `+${event.bucksGained} BB`,
                'buck',
              );
            }
            setJustClaimed({
              title: event.questTitle,
              coinsGained: event.coinsGained,
              bucksGained: event.bucksGained,
              xpGained: event.xpGained,
            });
            showToast(
              `Quest Complete! +${event.coinsGained} JC${
                event.bucksGained > 0 ? ` • +${event.bucksGained} BB` : ''
              }`,
              'levelup',
              2600,
            );
            audio.playSfx('coin');
            audio.playVoiceBark('happy');
            break;
          case 'RADIANT_TASK_ASSIGNED':
            setJustClaimed(null);
            showToast(`New Bonus Task: ${event.title}`);
            audio.playSfx('tap');
            break;
          case 'HOLE_DUG': {
            sceneManagerRef.current?.triggerDigHole(event.tileId);
            audio.playSfx('dig');
            if (event.lootType === 'coins' && event.coinsFound > 0) {
              sceneManagerRef.current?.spawnTilePopup(
                event.tileId,
                `+${event.coinsFound} JC`,
                'coin',
              );
              audio.playSfx('coin');
              showReaction('Ooh! Buried coins!', 'happy', 2100);
              showToast(
                `*Thwack!* Dug a hole & found +${event.coinsFound} JC!${
                  event.angerReduced > 0 ? ` (-${event.angerReduced} Anger)` : ''
                }`,
              );
            } else if (event.lootType === 'candy_shard') {
              sceneManagerRef.current?.spawnTilePopup(
                event.tileId,
                '✨ Candy Shard!',
                'buck',
              );
              sceneManagerRef.current?.triggerTileSparkle(event.tileId, '#ff85b3', 12);
              audio.playSfx('coin');
              showReaction('Sparkly Candy Shard!', 'levelup', 2300);
              showToast(
                `Unearthed a Candy Shard! +${event.xpGained} XP • +${event.coinsFound} JC`,
                'levelup',
                2400,
              );
            } else {
              if (event.angerReduced > 0) {
                sceneManagerRef.current?.spawnTilePopup(
                  event.tileId,
                  `-${event.angerReduced} Anger`,
                  'anger',
                );
              }
              showReaction(
                event.remainingAnger >= 50
                  ? 'Still grumpy... dig more!'
                  : 'Huff... felt kinda good!',
                'happy',
                1900,
              );
              showToast(
                event.angerReduced > 0
                  ? `*Thwack!* Dug a hole! (-${event.angerReduced} Anger • +${event.xpGained} XP)`
                  : `*Thwack!* Dug a hole! (+${event.xpGained} XP)`,
              );
            }
            break;
          }
          case 'HOLE_REFILLED':
            sceneManagerRef.current?.triggerTileSparkle(event.tileId, '#9fe0b4', 8);
            audio.playSfx('tap');
            showToast('Refilled hole — plot ready for building!');
            break;
          case 'SPACE_GIVEN':
            sceneManagerRef.current?.triggerRingUnlock(event.newRing);
            sceneManagerRef.current?.triggerHappyBounce();
            if (event.quietSpaceTileId) {
              sceneManagerRef.current?.spawnTilePopup(
                event.quietSpaceTileId,
                `Ring ${event.newRing} Unlocked!`,
                'buck',
              );
            }
            showReaction('Ahhh... so much space!!', 'levelup', 2800);
            showToast(
              `Ring ${event.newRing} Unlocked! Anger cleared & +${event.moodFloorBonus}% Mood floor!`,
              'levelup',
              3000,
            );
            audio.playSfx('level_up');
            audio.playVoiceBark('level_up');
            break;
          case 'QUIET_SPACE_CHANGED':
            if (event.inQuietSpace) {
              showReaction('Aaaah... hammock bliss~', 'sleep', 2200);
              showToast(
                event.angerReduced > 0
                  ? `Chilling in Quiet Space! (-${event.angerReduced} Anger)`
                  : 'Relaxing in the Quiet Space Hammock!',
              );
              audio.playSfx('warm');
            } else {
              sceneManagerRef.current?.triggerHappyBounce();
              showReaction('Feeling refreshed!', 'happy', 1800);
              audio.playSfx('wake');
            }
            break;
          case 'GUMDROP_RUN_COMPLETED':
            sceneManagerRef.current?.triggerHappyBounce();
            sceneManagerRef.current?.spawnTilePopup(
              'plot_pad_0',
              `+${event.beanBucksGained} BB`,
              'buck',
            );
            sceneManagerRef.current?.spawnTilePopup(
              'plot_pad_0',
              `+${event.jellyCoinsGained} JC`,
              'coin',
            );
            showReaction(
              event.isNewHighScore ? 'New Gumdrop High Score!!' : 'Bouncy gumdrop fun!!',
              event.isNewHighScore ? 'levelup' : 'happy',
              2600,
            );
            showToast(
              `Gumdrop Challenge! +${event.beanBucksGained} BB • +${event.jellyCoinsGained} JC • +${event.xpGained} XP`,
              'levelup',
              2800,
            );
            audio.playVoiceBark(event.isNewHighScore ? 'level_up' : 'happy');
            break;
          case 'LEVEL_UP':
            sceneManagerRef.current?.triggerHappyBounce();
            showReaction(`Level ${event.newLevel}! Yay!`, 'levelup', 2800);
            showToast(`Level ${event.newLevel} Reached!`, 'levelup', 2800);
            audio.playSfx('level_up');
            audio.playVoiceBark('level_up');
            break;
          case 'ACTION_REJECTED':
            showToast(event.reason);
            audio.playSfx('error');
            break;
          default:
            break;
        }
      }
    });

    return () => {
      detachLifecycle();
      unsubscribeEvents();
      audio.dispose();
      audioEngineRef.current = null;
      if (reactionTimerRef.current !== null) {
        clearTimeout(reactionTimerRef.current);
      }
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, [store, showReaction, showToast]);

  // Keep AudioEngine mute state and music mood synchronized with simulation state
  useEffect(() => {
    audioEngineRef.current?.setEnabled(state.settings.soundEnabled);
  }, [state.settings.soundEnabled]);

  useEffect(() => {
    const mood: MusicMood = activeBean.isSleeping
      ? 'sleepy'
      : state.weather.current === 'cozy_rain'
        ? 'cozy_rain'
        : 'cozy';
    audioEngineRef.current?.setMusicMood(mood);
    audioEngineRef.current?.setRainAmbience(state.weather.current === 'cozy_rain');
  }, [activeBean.isSleeping, state.weather.current]);

  // Keep 3D Larva BeanView, IslandView, and WeatherView synced with simulation state
  useEffect(() => {
    sceneManagerRef.current?.syncBeanState(activeBean, state.mode);
  }, [activeBean, state.mode]);

  useEffect(() => {
    sceneManagerRef.current?.syncIslandState(state);
  }, [state.island]);

  useEffect(() => {
    sceneManagerRef.current?.syncWeatherState(state.weather);
  }, [state.weather]);

  useEffect(() => {
    sceneManagerRef.current?.setPlacementMode(placementBuilding);
  }, [placementBuilding]);

  useEffect(() => {
    sceneManagerRef.current?.syncNpcState(state.quests.drBubblegumAtDoor);
  }, [state.quests.drBubblegumAtDoor]);

  const handleSceneReady = useCallback(
    (manager: SceneManager | null) => {
      sceneManagerRef.current = manager;
      if (manager) {
        const current = store.getState();
        manager.syncBeanState(getActiveBean(current), current.mode);
        manager.syncIslandState(current);
        manager.syncWeatherState(current.weather);
        manager.syncNpcState(current.quests.drBubblegumAtDoor);
        manager.setPlacementMode(placementBuildingRef.current);
      }
    },
    [store],
  );

  const handleFrameUpdate = useCallback(
    (
      dtSeconds: number,
      bubblePosition: ProjectedBubblePosition | null,
      floatingPopups: readonly ProjectedFloatingPopup[] = [],
      npcIndicator: ProjectedNpcIndicator | null = null,
    ) => {
      store.step(dtSeconds);

      const el = speechBubbleRef.current;
      if (el) {
        if (bubblePosition && bubblePosition.visible) {
          el.style.transform = `translate3d(${bubblePosition.x.toFixed(1)}px, ${bubblePosition.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
          el.style.visibility = 'visible';
        } else {
          el.style.visibility = 'hidden';
        }
      }

      const knockEl = knockIndicatorRef.current;
      if (knockEl) {
        if (npcIndicator && npcIndicator.visible) {
          const pulseScale = 0.96 + npcIndicator.pulse * 0.08;
          knockEl.style.transform = `translate3d(${npcIndicator.x.toFixed(1)}px, ${npcIndicator.y.toFixed(1)}px, 0) translate(-50%, -100%) scale(${pulseScale.toFixed(3)})`;
          knockEl.style.visibility = 'visible';
        } else {
          knockEl.style.visibility = 'hidden';
        }
      }

      // Sync projected floating +JC popups imperatively at 60 FPS (zero React re-renders per frame)
      const layer = floatingPopupLayerRef.current;
      if (layer) {
        const activeIds = new Set<number>();
        const nodes = popupNodesRef.current;

        for (const popup of floatingPopups) {
          if (!popup.visible) continue;
          activeIds.add(popup.id);
          let node = nodes.get(popup.id);
          if (!node) {
            node = document.createElement('div');
            node.className = `floating-popup floating-popup--${popup.accent}`;
            node.textContent = popup.text;
            layer.appendChild(node);
            nodes.set(popup.id, node);
          }
          node.style.transform = `translate3d(${popup.x.toFixed(1)}px, ${popup.y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${popup.scale.toFixed(3)})`;
          node.style.opacity = popup.opacity.toFixed(3);
        }

        for (const [id, node] of nodes.entries()) {
          if (!activeIds.has(id)) {
            node.remove();
            nodes.delete(id);
          }
        }
      }
    },
    [store],
  );

  const handleResetView = useCallback(() => {
    audioEngineRef.current?.playSfx('tap');
    sceneManagerRef.current?.resetCamera();
  }, []);

  const handleToggleSound = useCallback(() => {
    const nextEnabled = !store.getState().settings.soundEnabled;
    store.dispatch({
      type: 'UPDATE_SETTINGS',
      settings: { soundEnabled: nextEnabled },
    });
    const audio = audioEngineRef.current;
    if (!audio) return;
    audio.setEnabled(nextEnabled);
    if (nextEnabled) {
      void audio.unlock().then((ok) => {
        if (ok) {
          audio.playSfx('tap');
        }
      });
    }
  }, [store]);

  const handleSelectTab = useCallback(
    (tab: DockTab) => {
      audioEngineRef.current?.playSfx('tap');
      setActiveTab((prev) => {
        if (tab === 'farm' && prev !== 'farm') {
          store.dispatch({ type: 'CHECK_IN_GARDEN' });
        }
        return tab;
      });
      if (tab !== 'build') {
        setPlacementBuilding(null);
      }
    },
    [store],
  );

  const handlePadSelect = useCallback(
    (pad: string | null) => {
      const pendingBuild = placementBuildingRef.current;

      if (pendingBuild) {
        if (!pad) return;
        const currentState = store.getState();
        const emptyIds = getEmptyBuildTileIds(currentState);
        if (emptyIds.includes(pad)) {
          store.dispatch({
            type: 'PLACE_BUILDING',
            buildingType: pendingBuild,
            tileId: pad,
          });
          setPlacementBuilding(null);
          setSelectedPad(pad);
          setActiveTab('care');
        } else {
          audioEngineRef.current?.playSfx('error');
          showToast('Tap a glowing green empty plot pad!');
        }
        return;
      }

      if (pad) {
        const prevSelected = selectedPadRef.current;
        const currentState = store.getState();
        const tile = currentState.island.tiles[pad];
        // Quick second tap on a Hamburger Stand with ready coins collects immediately!
        if (
          prevSelected === pad &&
          tile?.building === 'hamburger_stand' &&
          Math.floor(tile.pendingCoins ?? 0) >= 1
        ) {
          store.dispatch({ type: 'COLLECT_STAND_INCOME', tileId: pad });
          return;
        }
        // Quick second tap on a ripe Garden Plot harvests immediately!
        if (
          prevSelected === pad &&
          tile?.building === 'garden_plot' &&
          isCropReadyToHarvest(tile.crop)
        ) {
          store.dispatch({ type: 'HARVEST_CROP', tileId: pad });
          return;
        }
        // Quick second tap on a ripe Apple Tree picks 3 apples immediately!
        if (prevSelected === pad && tile && isAppleTreeReady(tile)) {
          store.dispatch({ type: 'HARVEST_APPLE_TREE', tileId: pad });
          return;
        }
        // Quick second tap on Quiet Space Corner hops in/out of the hammock!
        if (prevSelected === pad && tile?.building === 'quiet_space_corner') {
          store.dispatch({ type: 'USE_QUIET_SPACE' });
          return;
        }
        // Quick second tap on an open dirt pad digs a tactile 3D hole!
        if (
          prevSelected === pad &&
          tile &&
          tile.building === null &&
          tile.ring <= currentState.island.unlockedRing &&
          !currentState.island.dugHoles.includes(pad)
        ) {
          store.dispatch({ type: 'DIG_HOLE', tileId: pad });
          return;
        }
        audioEngineRef.current?.playSfx('tap');
      }
      setSelectedPad(pad);
    },
    [store, showToast],
  );

  const handleStartPlacement = useCallback((buildingType: BuildingType) => {
    audioEngineRef.current?.playSfx('tap');
    setPlacementBuilding(buildingType);
  }, []);

  const handleBuildOnSelectedPad = useCallback(
    (buildingType: BuildingType, tileId: string) => {
      const res = store.dispatch({
        type: 'PLACE_BUILDING',
        buildingType,
        tileId,
      });
      if (res.events.some((e) => e.type === 'BUILDING_PLACED')) {
        setPlacementBuilding(null);
        setSelectedPad(tileId);
        setActiveTab('care');
      }
    },
    [store],
  );

  const handleCancelPlacement = useCallback(() => {
    audioEngineRef.current?.playSfx('tap');
    setPlacementBuilding(null);
  }, []);

  const handleUpgradeHouse = useCallback(() => {
    store.dispatch({ type: 'UPGRADE_HOUSE' });
  }, [store]);

  const handleDigHole = useCallback(
    (tileId: string) => {
      store.dispatch({ type: 'DIG_HOLE', tileId });
    },
    [store],
  );

  const handleRefillHole = useCallback(
    (tileId: string) => {
      store.dispatch({ type: 'REFILL_HOLE', tileId });
    },
    [store],
  );

  const handleGiveItSpace = useCallback(
    (tileId?: string) => {
      const res = store.dispatch({ type: 'GIVE_IT_SPACE', tileId });
      if (res.events.some((e) => e.type === 'SPACE_GIVEN')) {
        setPlacementBuilding(null);
        setActiveTab('care');
      }
    },
    [store],
  );

  const handleToggleQuietSpace = useCallback(() => {
    store.dispatch({ type: 'USE_QUIET_SPACE' });
  }, [store]);

  const handleQuickAngerAction = useCallback(() => {
    const current = store.getState();
    if (hasQuietSpaceCorner(current)) {
      store.dispatch({ type: 'USE_QUIET_SPACE', relaxing: true });
      return;
    }
    if (current.currencies.beanBucks >= ANGER_CONFIG.giveItSpaceCostBB) {
      handleGiveItSpace();
      return;
    }
    const diggable = getDiggableTileIds(current);
    if (diggable.length > 0 && diggable[0]) {
      setSelectedPad(diggable[0]);
      sceneManagerRef.current?.setSelectedPad(diggable[0]);
      store.dispatch({ type: 'DIG_HOLE', tileId: diggable[0] });
    } else {
      audioEngineRef.current?.playSfx('error');
      showToast('No open dirt plots left — refill a hole or earn 14 BB to Give It Space!');
    }
  }, [store, handleGiveItSpace, showToast]);

  const handleCompleteOnboarding = useCallback(
    (beanName: string, parentTitle: string) => {
      store.dispatch({ type: 'COMPLETE_ONBOARDING', beanName, parentTitle });
    },
    [store],
  );

  const handleFeedApple = useCallback(() => {
    store.dispatch({ type: 'FEED_APPLE' });
  }, [store]);

  const handleBuyApple = useCallback(() => {
    store.dispatch({ type: 'BUY_APPLE', quantity: 1 });
  }, [store]);

  const handleToggleSleep = useCallback(() => {
    store.dispatch({ type: 'TOGGLE_SLEEP' });
  }, [store]);

  const handleWarmUp = useCallback(() => {
    if (store.getState().inventory.blankets > 0) {
      store.dispatch({ type: 'USE_BLANKET' });
    } else {
      store.dispatch({ type: 'WARM_BY_HEARTH' });
    }
  }, [store]);

  const handleWash = useCallback(() => {
    store.dispatch({ type: 'SPONGE_BATH' });
  }, [store]);

  const handleUseToilet = useCallback(() => {
    store.dispatch({ type: 'USE_TOILET' });
  }, [store]);

  const handleCollectStand = useCallback(
    (tileId: string) => {
      store.dispatch({ type: 'COLLECT_STAND_INCOME', tileId });
    },
    [store],
  );

  const handleGrabFreeBurger = useCallback(
    (tileId: string) => {
      store.dispatch({ type: 'GRAB_FREE_BURGER', tileId });
    },
    [store],
  );

  const handlePet = useCallback(() => {
    store.dispatch({ type: 'PET_BEAN' });
  }, [store]);

  const handleBeanTap = useCallback(
    (beanId: string) => {
      if (!store.getState().onboarded) return;
      store.dispatch({ type: 'PET_BEAN', beanId });
    },
    [store],
  );

  const handleDismissSelectedPad = useCallback(() => {
    audioEngineRef.current?.playSfx('tap');
    setSelectedPad(null);
    sceneManagerRef.current?.setSelectedPad(null);
  }, []);

  const handleOpenDialogue = useCallback(() => {
    if (!store.getState().onboarded) return;
    audioEngineRef.current?.playSfx('tap');
    setJustClaimed(null);
    setDialogueOpen(true);
  }, [store]);

  const handleCloseDialogue = useCallback(() => {
    audioEngineRef.current?.playSfx('tap');
    setDialogueOpen(false);
    setJustClaimed(null);
  }, []);

  const handleClaimQuest = useCallback(
    (questId: string) => {
      store.dispatch({ type: 'CLAIM_QUEST_REWARD', questId });
    },
    [store],
  );

  const handleRequestRadiantTask = useCallback(() => {
    store.dispatch({ type: 'REQUEST_RADIANT_TASK' });
  }, [store]);

  const handleNpcTap = useCallback(
    (npcId: string) => {
      if (npcId !== 'dr_bubblegum') return;
      handleOpenDialogue();
    },
    [handleOpenDialogue],
  );

  const handleFeatherTap = useCallback(
    (featherId: string) => {
      if (!store.getState().onboarded) return;
      store.dispatch({ type: 'COLLECT_FEATHER', featherId });
    },
    [store],
  );

  const handlePlantCrop = useCallback(
    (tileId: string, cropId: CropId) => {
      store.dispatch({ type: 'PLANT_CROP', tileId, cropId });
    },
    [store],
  );

  const handleWaterCrop = useCallback(
    (tileId: string) => {
      store.dispatch({ type: 'WATER_CROP', tileId });
    },
    [store],
  );

  const handleHarvestCrop = useCallback(
    (tileId: string) => {
      store.dispatch({ type: 'HARVEST_CROP', tileId });
    },
    [store],
  );

  const handleHarvestAppleTree = useCallback(
    (tileId: string) => {
      store.dispatch({ type: 'HARVEST_APPLE_TREE', tileId });
    },
    [store],
  );

  const handleOpenFeatherKnit = useCallback(() => {
    audioEngineRef.current?.playSfx('tap');
    setFeatherKnitOpen(true);
  }, []);

  const handleCloseFeatherKnit = useCallback(() => {
    audioEngineRef.current?.playSfx('tap');
    setFeatherKnitOpen(false);
  }, []);

  const handleOpenGumdrop = useCallback(() => {
    audioEngineRef.current?.playSfx('tap');
    setGumdropOpen(true);
  }, []);

  const handleCloseGumdrop = useCallback(() => {
    audioEngineRef.current?.playSfx('tap');
    setGumdropOpen(false);
  }, []);

  const handlePlaySfx = useCallback((sfx: SfxName) => {
    audioEngineRef.current?.playSfx(sfx);
  }, []);

  const handleCompleteGumdropRun = useCallback(
    (payload: GumdropChallengeResultPayload) => {
      store.dispatch({
        type: 'COMPLETE_GUMDROP_RUN',
        score: payload.score,
        maxCombo: payload.maxCombo,
        matchedCount: payload.matchedCount,
        caughtCount: payload.caughtCount,
        bombsHit: payload.bombsHit,
        durationSec: payload.durationSec,
      });
    },
    [store],
  );

  const handleCatchMiniGameFeather = useCallback(() => {
    store.dispatch({ type: 'COLLECT_FEATHER', fromMiniGame: true });
  }, [store]);

  const handleKnitBlanket = useCallback(() => {
    store.dispatch({ type: 'KNIT_BLANKET' });
  }, [store]);

  const handleWrapBlanket = useCallback(() => {
    store.dispatch({ type: 'USE_BLANKET' });
  }, [store]);

  const handleGoToBuildGarden = useCallback(() => {
    audioEngineRef.current?.playSfx('tap');
    setActiveTab('build');
    setPlacementBuilding('garden_plot');
  }, []);

  const handleWeatherTap = useCallback(() => {
    const currentWeather = store.getState().weather.current;
    if (currentWeather === 'chilly_wind') {
      handleOpenFeatherKnit();
    } else {
      handleSelectTab('farm');
    }
  }, [store, handleOpenFeatherKnit, handleSelectTab]);

  const needSpeechCue = state.onboarded
    ? getBeanSpeechCue(activeBean, state.parentTitle, state.mode, {
        unlockedRing: state.island.unlockedRing,
        beanBucks: state.currencies.beanBucks,
        holesDug: state.quests.counters.holesDug,
      })
    : null;

  // Sync passive Jelly Bean vocal barks to urgent speech bubbles ("Hungry!", "Cold!", "Sleep, sleep!")
  useEffect(() => {
    if (!state.onboarded || !needSpeechCue) {
      lastSpokenCueRef.current = null;
      return;
    }

    const cueSignature = `${needSpeechCue.cue}:${needSpeechCue.message}`;
    if (cueSignature === lastSpokenCueRef.current) {
      return;
    }
    lastSpokenCueRef.current = cueSignature;

    const bark = mapSpeechCueToBark(needSpeechCue.cue, activeBean.isSleeping);
    if (bark) {
      audioEngineRef.current?.playVoiceBark(bark, {
        passive: true,
        cueKey: needSpeechCue.cue,
      });
    }
  }, [state.onboarded, needSpeechCue, activeBean.isSleeping]);

  const speechText = state.onboarded
    ? reaction?.message ??
      needSpeechCue?.message ??
      (activeBean.isSleeping ? 'Zzz... Jellybean, sleep, sleep.' : null)
    : null;

  const speechToneClass = getSpeechBubbleTone(
    needSpeechCue?.cue ?? null,
    reaction,
    activeBean.isSleeping,
  );

  const mainQuestView = getActiveMainQuestView(state);
  const radiantTaskView = getActiveRadiantTaskView(state);
  const readyQuest = getReadyToClaimQuest(state);
  const trackerQuest = readyQuest ?? mainQuestView ?? radiantTaskView;

  const selectedTile = selectedPad ? state.island.tiles[selectedPad] ?? null : null;
  const standRatePerMin = getHamburgerStandRatePerMin(state);
  const showTileCard =
    state.onboarded &&
    selectedTile !== null &&
    activeTab !== 'build' &&
    activeTab !== 'farm' &&
    activeTab !== 'play' &&
    !placementBuilding;
  const isBeanCold = activeBean.needs.warmth < LOW_NEED_THRESHOLD;
  const isBeanCurrentlyAngry = isBeanAngry(activeBean);
  const hasQuietSpace = hasQuietSpaceCorner(state);
  const canGiveSpaceNow =
    !hasQuietSpace &&
    state.island.unlockedRing === 0 &&
    state.currencies.beanBucks >= ANGER_CONFIG.giveItSpaceCostBB;
  const missingSpaceBucks = Math.max(
    0,
    ANGER_CONFIG.giveItSpaceCostBB - state.currencies.beanBucks,
  );
  const showAngerBanner =
    state.onboarded &&
    !state.quests.drBubblegumAtDoor &&
    !offlineSummary &&
    (isBeanCurrentlyAngry || (activeBean.anger >= 30 && canGiveSpaceNow));
  const showChillyBanner =
    state.onboarded &&
    !state.quests.drBubblegumAtDoor &&
    !showAngerBanner &&
    (state.weather.current === 'chilly_wind' || isBeanCold);
  const selectedTileIsHole =
    selectedTile !== null && state.island.dugHoles.includes(selectedTile.id);

  const farmSheetNode = (
    <GardenSheet
      state={state}
      selectedPad={selectedPad}
      onPlantCrop={handlePlantCrop}
      onWaterCrop={handleWaterCrop}
      onHarvestCrop={handleHarvestCrop}
      onHarvestAppleTree={handleHarvestAppleTree}
      onOpenFeatherKnit={handleOpenFeatherKnit}
      onGoToBuildGarden={handleGoToBuildGarden}
      onSelectPad={(padId) => {
        setSelectedPad(padId);
        sceneManagerRef.current?.setSelectedPad(padId);
      }}
      onClose={() => handleSelectTab('care')}
    />
  );

  const buildSheetNode = (
    <BuildSheet
      state={state}
      selectedPad={selectedPad}
      placementBuilding={placementBuilding}
      onStartPlacement={handleStartPlacement}
      onBuildOnSelectedPad={handleBuildOnSelectedPad}
      onCancelPlacement={handleCancelPlacement}
      onUpgradeHouse={handleUpgradeHouse}
      onGiveItSpace={handleGiveItSpace}
      onClose={() => handleSelectTab('care')}
    />
  );

  const playSheetNode = (
    <PlaySheet
      state={state}
      onLaunchGumdrop={handleOpenGumdrop}
      onLaunchFeatherKnit={handleOpenFeatherKnit}
      onClose={() => handleSelectTab('care')}
    />
  );

  return (
    <div className="app-shell">
      <CanvasViewport
        lowPowerMode={state.settings.lowPowerMode}
        onPadSelect={handlePadSelect}
        onBeanTap={handleBeanTap}
        onNpcTap={handleNpcTap}
        onFeatherTap={handleFeatherTap}
        onFrameUpdate={handleFrameUpdate}
        onSceneReady={handleSceneReady}
      />

      {/* 3D-to-2D projected speech bubble, Dr. Bubblegum *KNOCK KNOCK* indicator & floating +JC popups */}
      <div className="bubble-layer" aria-hidden={!speechText && !state.quests.drBubblegumAtDoor}>
        <div
          ref={speechBubbleRef}
          className={`speech-bubble ${speechToneClass}${speechText ? ' speech-bubble--shown' : ''}`}
          role="status"
          aria-live="polite"
        >
          {speechText && (
            <>
              <span className="speech-bubble-text">{speechText}</span>
              <span className="speech-bubble-tail" aria-hidden="true" />
            </>
          )}
        </div>
        {state.onboarded && state.quests.drBubblegumAtDoor && (
          <button
            ref={knockIndicatorRef}
            type="button"
            className="knock-indicator-pill"
            onClick={handleOpenDialogue}
            aria-label="Answer Dr. Bubblegum at your door"
          >
            <span className="knock-indicator-text">*KNOCK KNOCK*</span>
            <span className="knock-indicator-tail" aria-hidden="true" />
          </button>
        )}
        <div ref={floatingPopupLayerRef} className="floating-popup-layer" aria-hidden="true" />
      </div>

      {state.onboarded && (
        <TopHud
          bean={activeBean}
          jellyCoins={state.currencies.jellyCoins}
          beanBucks={state.currencies.beanBucks}
          weather={state.weather.current}
          forecast={state.weather.forecast}
          feathers={state.inventory.feathers}
          unlockedRing={state.island.unlockedRing}
          soundEnabled={state.settings.soundEnabled}
          onToggleSound={handleToggleSound}
          onResetView={handleResetView}
          onWeatherTap={handleWeatherTap}
          onAngerTap={handleQuickAngerAction}
        />
      )}

      {!state.onboarded && (
        <div className="onboarding-audio-bar">
          <AudioToggle
            enabled={state.settings.soundEnabled}
            onToggle={handleToggleSound}
          />
        </div>
      )}

      {state.onboarded && state.quests.drBubblegumAtDoor && (
        <div className="knock-banner-wrap">
          <button
            type="button"
            className="knock-banner-card"
            onClick={handleOpenDialogue}
            aria-label="Dr. Bubblegum is knocking at your door. Tap to answer."
          >
            <img
              src={resolveAssetUrl('assets/icons/dr_bubblegum.png')}
              alt=""
              aria-hidden="true"
              className="knock-banner-avatar"
              width={36}
              height={36}
            />
            <div className="knock-banner-copy">
              <strong>*KNOCK KNOCK* — Dr. Bubblegum is at your door!</strong>
              <span>
                {readyQuest
                  ? `Tap to claim: ${readyQuest.title}`
                  : 'Tap to greet the Professor'}
              </span>
            </div>
            <span className="knock-banner-cta">Answer</span>
          </button>
        </div>
      )}

      {state.onboarded && !state.quests.drBubblegumAtDoor && !offlineSummary && trackerQuest && (
        <div className="quest-pill-wrap">
          <button
            type="button"
            className="hud-pill quest-tracker-pill"
            onClick={handleOpenDialogue}
            aria-label={`Active quest: ${trackerQuest.title}`}
          >
            <img
              src={resolveAssetUrl('assets/icons/dr_bubblegum.png')}
              alt=""
              aria-hidden="true"
              className="quest-tracker-icon"
              width={20}
              height={20}
            />
            <span className="quest-tracker-title">{trackerQuest.title}</span>
            <span className="quest-tracker-count">
              {trackerQuest.progress.current}/{trackerQuest.progress.target}
            </span>
          </button>
        </div>
      )}

      {showAngerBanner && (
        <div className="anger-banner-wrap">
          <button
            type="button"
            className={`anger-banner-card${canGiveSpaceNow ? ' anger-banner-card--ready' : ''}`}
            onClick={handleQuickAngerAction}
            aria-label={
              hasQuietSpace
                ? `Calm ${activeBean.name} in the Quiet Space Hammock`
                : canGiveSpaceNow
                  ? `Give ${activeBean.name} Space for ${ANGER_CONFIG.giveItSpaceCostBB} Bean Bucks`
                  : `Dig a hole to calm ${activeBean.name}`
            }
          >
            <img
              src={resolveAssetUrl(
                hasQuietSpace || canGiveSpaceNow
                  ? 'assets/icons/quiet_space_corner.png'
                  : 'assets/icons/dug_hole.png',
              )}
              alt=""
              aria-hidden="true"
              className="chilly-banner-icon"
              width={32}
              height={32}
            />
            <div className="chilly-banner-copy">
              <strong>
                {hasQuietSpace
                  ? `${activeBean.name} is steaming! Try the Hammock!`
                  : canGiveSpaceNow
                    ? `Ready to Give ${activeBean.name} Space!`
                    : `${activeBean.name} is angry at you! (${Math.round(activeBean.anger)}%)`}
              </strong>
              <span>
                {hasQuietSpace
                  ? 'Tap to lounge in the Quiet Space Corner and cool down.'
                  : canGiveSpaceNow
                    ? `Spend ${ANGER_CONFIG.giveItSpaceCostBB} BB to unlock Ring 1 & clear Anger to 0!`
                    : `Need ${missingSpaceBucks} more BB to Give It Space — or dig a hole!`}
              </span>
            </div>
            <span className="anger-banner-cta">
              {hasQuietSpace ? 'Relax' : canGiveSpaceNow ? '14 BB' : 'Dig!'}
            </span>
          </button>
        </div>
      )}

      {showChillyBanner && !offlineSummary && (
        <div className="chilly-banner-wrap">
          <button
            type="button"
            className="chilly-banner-card"
            onClick={handleOpenFeatherKnit}
            aria-label="Open Feather Catch and Blanket Knitting workshop"
          >
            <img
              src={resolveAssetUrl(
                state.inventory.feathers >= FARM_CONFIG.feathersPerBlanket
                  ? 'assets/icons/knitted_blanket.png'
                  : 'assets/icons/feather.png',
              )}
              alt=""
              aria-hidden="true"
              className="chilly-banner-icon"
              width={32}
              height={32}
            />
            <div className="chilly-banner-copy">
              <strong>
                {isBeanCold
                  ? `${activeBean.name} is cold! Knit a Blanket!`
                  : 'Chilly Wind! Tap floating feathers!'}
              </strong>
              <span>
                {state.inventory.feathers >= FARM_CONFIG.feathersPerBlanket
                  ? `${state.inventory.feathers}/${FARM_CONFIG.feathersPerBlanket} Feathers ready — tap to knit!`
                  : `Gathered ${state.inventory.feathers}/${FARM_CONFIG.feathersPerBlanket} Feathers`}
              </span>
            </div>
            <span className="chilly-banner-cta">
              {state.inventory.feathers >= FARM_CONFIG.feathersPerBlanket ? 'Knit!' : 'Catch'}
            </span>
          </button>
        </div>
      )}

      {state.onboarded && offlineSummary && (
        <div className="welcome-back-wrap">
          <div className="welcome-back-card" role="status" aria-live="polite">
            <div className="welcome-back-copy">
              <strong>Welcome back, {state.parentTitle}!</strong>
              <span>
                You were away {formatAwayDuration(offlineSummary.cappedSeconds)}
                {offlineSummary.sleptRestored ? ' — your Jelly Bean had a cozy rest!' : '.'}
                {offlineSummary.coinsEarned > 0
                  ? ` Hamburger Stand earned +${offlineSummary.coinsEarned} JC ready to collect!`
                  : ''}
                {offlineSummary.cropsRipened > 0
                  ? ` ${offlineSummary.cropsRipened} garden ${
                      offlineSummary.cropsRipened === 1 ? 'crop' : 'crops'
                    } ripened!`
                  : ''}
              </span>
            </div>
            <button
              type="button"
              className="welcome-back-dismiss"
              onClick={store.dismissOfflineSummary}
              aria-label="Dismiss welcome back summary"
            >
              OK
            </button>
          </div>
        </div>
      )}

      <div className="hud-spacer" aria-hidden="true" />

      {state.onboarded && rewardToast && (
        <div className="toast-banner" role="status" aria-live="polite">
          <span
            key={rewardToast.id}
            className={`hud-pill toast-pill${
              rewardToast.accent === 'levelup' ? ' toast-pill--levelup' : ''
            }`}
          >
            {rewardToast.message}
          </span>
        </div>
      )}

      {showTileCard && selectedTile && (
        <div className="tile-card-wrap" role="region" aria-label="Selected plot actions">
          <div className="tile-action-card">
            <div className="tile-action-header">
              <div className="tile-action-title-group">
                {selectedTile.building === 'toilet' && (
                  <img
                    src={resolveAssetUrl('assets/icons/toilet.png')}
                    alt=""
                    aria-hidden="true"
                    className="tile-action-icon"
                    width={34}
                    height={34}
                  />
                )}
                {selectedTile.building === 'hamburger_stand' && (
                  <img
                    src={resolveAssetUrl('assets/icons/hamburger_stand.png')}
                    alt=""
                    aria-hidden="true"
                    className="tile-action-icon"
                    width={34}
                    height={34}
                  />
                )}
                {selectedTile.building === 'garden_plot' && (
                  <img
                    src={resolveAssetUrl(
                      selectedTile.crop
                        ? getCropDefinition(selectedTile.crop.cropId)?.iconPath ??
                            'assets/icons/garden_plot.png'
                        : 'assets/icons/garden_plot.png',
                    )}
                    alt=""
                    aria-hidden="true"
                    className="tile-action-icon"
                    width={34}
                    height={34}
                  />
                )}
                {selectedTile.building === 'apple_tree' && (
                  <img
                    src={resolveAssetUrl('assets/icons/apple_tree.png')}
                    alt=""
                    aria-hidden="true"
                    className="tile-action-icon"
                    width={34}
                    height={34}
                  />
                )}
                {selectedTile.building === 'feather_loom' && (
                  <img
                    src={resolveAssetUrl('assets/icons/feather_loom.png')}
                    alt=""
                    aria-hidden="true"
                    className="tile-action-icon"
                    width={34}
                    height={34}
                  />
                )}
                {selectedTile.building === 'quiet_space_corner' && (
                  <img
                    src={resolveAssetUrl('assets/icons/quiet_space_corner.png')}
                    alt=""
                    aria-hidden="true"
                    className="tile-action-icon"
                    width={34}
                    height={34}
                  />
                )}
                {selectedTile.building === null && selectedTileIsHole && (
                  <img
                    src={resolveAssetUrl('assets/icons/dug_hole.png')}
                    alt=""
                    aria-hidden="true"
                    className="tile-action-icon"
                    width={34}
                    height={34}
                  />
                )}
                <div>
                  <strong className="tile-action-title">
                    {selectedTileIsHole
                      ? `Dug Hole (${formatPadLabel(selectedTile.id, null)})`
                      : formatPadLabel(selectedTile.id, selectedTile.building)}
                  </strong>
                  <div className="tile-action-sub">
                    {selectedTile.building === 'hamburger_stand' &&
                      `${Math.round(standRatePerMin)} JC/min • ${Math.floor(selectedTile.pendingCoins ?? 0)} JC ready`}
                    {selectedTile.building === 'toilet' && 'Restores 100% Hygiene + 5 JC bonus'}
                    {selectedTile.building === 'starter_house' &&
                      `Tier ${selectedTile.buildingTier} / 4 Cozy Home`}
                    {selectedTile.building === 'garden_plot' &&
                      (selectedTile.crop
                        ? isCropReadyToHarvest(selectedTile.crop)
                          ? `${getCropDefinition(selectedTile.crop.cropId)?.name ?? 'Crop'} is ripe & glowing!`
                          : `${getCropDefinition(selectedTile.crop.cropId)?.name ?? 'Crop'} • ${Math.ceil(
                              getCropRemainingSeconds(selectedTile.crop, state.weather.current),
                            )}s left`
                        : 'Empty garden soil — ready for seeds!')}
                    {selectedTile.building === 'apple_tree' &&
                      (isAppleTreeReady(selectedTile)
                        ? '3 crisp Apples ready to harvest!'
                        : `Regrowing Apples (${Math.ceil(selectedTile.appleRegrowSec ?? 0)}s left)`)}
                    {selectedTile.building === 'feather_loom' &&
                      `Feathers ${state.inventory.feathers}/${FARM_CONFIG.feathersPerBlanket} • +15 XP & +10 JC bonus`}
                    {selectedTile.building === 'quiet_space_corner' &&
                      'Hammock sanctuary • +20% permanent Mood floor'}
                    {selectedTile.building === null &&
                      (selectedTileIsHole
                        ? 'A freshly dug hole — refill anytime to build here.'
                        : `Open Ring ${selectedTile.ring} dirt plot — tap to Dig or Build!`)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="tile-action-close"
                onClick={handleDismissSelectedPad}
                aria-label="Close plot card"
              >
                ✕
              </button>
            </div>

            <div className="tile-action-buttons">
              {selectedTile.building === 'hamburger_stand' && (
                <>
                  <button
                    type="button"
                    className="tile-cta-btn tile-cta-btn--gold"
                    disabled={Math.floor(selectedTile.pendingCoins ?? 0) < 1}
                    onClick={() => handleCollectStand(selectedTile.id)}
                  >
                    <img
                      src={resolveAssetUrl('assets/icons/jelly_coin.png')}
                      alt=""
                      aria-hidden="true"
                      className="cost-mini-icon"
                      width={16}
                      height={16}
                    />
                    <span>
                      {Math.floor(selectedTile.pendingCoins ?? 0) >= 1
                        ? `Collect +${Math.floor(selectedTile.pendingCoins ?? 0)} JC`
                        : 'Earning JC...'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="tile-cta-btn tile-cta-btn--pink"
                    disabled={(selectedTile.burgerCooldownSec ?? 0) > 0}
                    onClick={() => handleGrabFreeBurger(selectedTile.id)}
                  >
                    <span>
                      {(selectedTile.burgerCooldownSec ?? 0) > 0
                        ? `Burger (${Math.ceil(selectedTile.burgerCooldownSec ?? 0)}s)`
                        : '🍔 Free Burger'}
                    </span>
                  </button>
                </>
              )}

              {selectedTile.building === 'toilet' && (
                <button
                  type="button"
                  className="tile-cta-btn tile-cta-btn--pink"
                  onClick={handleUseToilet}
                >
                  <span>Use Toilet (+100% Clean, +5 JC)</span>
                </button>
              )}

              {selectedTile.building === 'starter_house' && (() => {
                const nextTier = getHouseUpgradeTier(selectedTile.buildingTier);
                const affordable = nextTier
                  ? canAfford(state, nextTier.costJellyCoins, nextTier.costBeanBucks)
                  : false;
                return (
                  <>
                    {state.quests.drBubblegumAtDoor && (
                      <button
                        type="button"
                        className="tile-cta-btn tile-cta-btn--pink"
                        onClick={handleOpenDialogue}
                      >
                        <span>🚪 Answer Door</span>
                      </button>
                    )}
                    {nextTier ? (
                      <button
                        type="button"
                        className="tile-cta-btn tile-cta-btn--gold"
                        disabled={!affordable}
                        onClick={handleUpgradeHouse}
                      >
                        <span>
                          Upgrade ({nextTier.costJellyCoins} JC)
                        </span>
                      </button>
                    ) : (
                      <span className="tile-max-note">Fully upgraded Gingerbread Manor!</span>
                    )}
                  </>
                );
              })()}

              {selectedTile.building === 'garden_plot' && (
                <>
                  {selectedTile.crop ? (
                    isCropReadyToHarvest(selectedTile.crop) ? (
                      <button
                        type="button"
                        className="tile-cta-btn tile-cta-btn--gold"
                        onClick={() => handleHarvestCrop(selectedTile.id)}
                      >
                        <span>
                          {selectedTile.crop.cropId === 'hundred_beans'
                            ? '✨ Harvest 100 Jelly Beans!'
                            : `✨ Harvest ${
                                getCropDefinition(selectedTile.crop.cropId)?.name ?? 'Crop'
                              }`}
                        </span>
                      </button>
                    ) : (
                      <>
                        {!selectedTile.crop.watered && state.weather.current !== 'cozy_rain' && (
                          <button
                            type="button"
                            className="tile-cta-btn tile-cta-btn--mint"
                            onClick={() => handleWaterCrop(selectedTile.id)}
                          >
                            <span>💧 Water (1.25x)</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="tile-cta-btn tile-cta-btn--pink"
                          onClick={() => handleSelectTab('farm')}
                        >
                          <span>🌱 Open Garden</span>
                        </button>
                      </>
                    )
                  ) : (
                    <button
                      type="button"
                      className="tile-cta-btn tile-cta-btn--mint"
                      onClick={() => handleSelectTab('farm')}
                    >
                      <span>🌱 Plant Seeds</span>
                    </button>
                  )}
                </>
              )}

              {selectedTile.building === 'apple_tree' && (
                <button
                  type="button"
                  className="tile-cta-btn tile-cta-btn--gold"
                  disabled={!isAppleTreeReady(selectedTile)}
                  onClick={() => handleHarvestAppleTree(selectedTile.id)}
                >
                  <span>
                    {isAppleTreeReady(selectedTile)
                      ? '🍎 Pick 3 Apples'
                      : `Regrowing (${Math.ceil(selectedTile.appleRegrowSec ?? 0)}s)`}
                  </span>
                </button>
              )}

              {selectedTile.building === 'feather_loom' && (
                <button
                  type="button"
                  className="tile-cta-btn tile-cta-btn--pink"
                  onClick={handleOpenFeatherKnit}
                >
                  <span>
                    {state.inventory.feathers >= FARM_CONFIG.feathersPerBlanket
                      ? '🧶 Knit Blanket on Loom!'
                      : `🪶 Gather Feathers (${state.inventory.feathers}/5)`}
                  </span>
                </button>
              )}

              {selectedTile.building === 'quiet_space_corner' && (
                <button
                  type="button"
                  className="tile-cta-btn tile-cta-btn--mint"
                  onClick={handleToggleQuietSpace}
                >
                  <span>
                    {activeBean.isInQuietSpace ? '✨ Hop Out of Hammock' : '🌴 Chill in Hammock'}
                  </span>
                </button>
              )}

              {selectedTile.building === null && selectedTileIsHole && (
                <button
                  type="button"
                  className="tile-cta-btn tile-cta-btn--mint"
                  onClick={() => handleRefillHole(selectedTile.id)}
                >
                  <span>🪴 Refill Hole</span>
                </button>
              )}

              {selectedTile.building === null && !selectedTileIsHole && (
                <>
                  <button
                    type="button"
                    className="tile-cta-btn tile-cta-btn--earth"
                    onClick={() => handleDigHole(selectedTile.id)}
                  >
                    <img
                      src={resolveAssetUrl('assets/icons/dug_hole.png')}
                      alt=""
                      aria-hidden="true"
                      className="cost-mini-icon"
                      width={16}
                      height={16}
                    />
                    <span>Dig Hole</span>
                  </button>
                  <button
                    type="button"
                    className="tile-cta-btn tile-cta-btn--mint"
                    onClick={() => handleSelectTab('build')}
                  >
                    <span>Build Here</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {state.onboarded && (
        <BottomDock
          activeTab={activeTab}
          bean={activeBean}
          apples={state.inventory.apples}
          blankets={state.inventory.blankets}
          jellyCoins={state.currencies.jellyCoins}
          hasToilet={hasToiletBuilt}
          farmSheet={farmSheetNode}
          buildSheet={buildSheetNode}
          playSheet={playSheetNode}
          onSelectTab={handleSelectTab}
          onFeedApple={handleFeedApple}
          onBuyApple={handleBuyApple}
          onToggleSleep={handleToggleSleep}
          onWarmUp={handleWarmUp}
          onWash={handleWash}
          onUseToilet={handleUseToilet}
          onPet={handlePet}
        />
      )}

      {state.onboarded && featherKnitOpen && (
        <FeatherKnitOverlay
          beanName={activeBean.name}
          parentTitle={state.parentTitle}
          feathers={state.inventory.feathers}
          blankets={state.inventory.blankets}
          hasFeatherLoom={hasBuilding(state, 'feather_loom')}
          weather={state.weather.current}
          isCold={isBeanCold}
          onCatchFeather={handleCatchMiniGameFeather}
          onKnitBlanket={handleKnitBlanket}
          onWrapBlanket={handleWrapBlanket}
          onClose={handleCloseFeatherKnit}
        />
      )}

      {state.onboarded && gumdropOpen && (
        <GumdropChallengeModal
          beanName={activeBean.name}
          flavorId={activeBean.flavorId}
          mode={state.mode}
          highScore={state.minigames.gumdrop.highScore}
          bestCombo={state.minigames.gumdrop.bestCombo}
          runsCompleted={state.minigames.gumdrop.runsCompleted}
          currentBeanBucks={state.currencies.beanBucks}
          onPlaySfx={handlePlaySfx}
          onCompleteRun={handleCompleteGumdropRun}
          onClose={handleCloseGumdrop}
        />
      )}

      {state.onboarded && dialogueOpen && (
        <DialogueModal
          state={state}
          mainQuest={mainQuestView}
          radiantTask={radiantTaskView}
          justClaimed={justClaimed}
          onClaimQuest={handleClaimQuest}
          onRequestRadiantTask={handleRequestRadiantTask}
          onClose={handleCloseDialogue}
        />
      )}

      {!state.onboarded && (
        <OnboardingModal
          defaultBeanName={activeBean.name}
          defaultParentTitle={state.parentTitle}
          onComplete={handleCompleteOnboarding}
        />
      )}
    </div>
  );
}
