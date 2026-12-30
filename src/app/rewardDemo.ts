// Development fixtures only. Never persist simulated achievements.
import type { RewardState } from '../workshop/catalog';
import type { Summary } from './usageSettings';
import { badgeIds } from './badges';
import rewards from '../workshop/rewards.json';

const samples: Record<string, [number, number]> = {
  'first-day': [1, 1],
  'together-hour': [3600, 3600],
  'together-ten-hours': [21600, 36000],
  'active-seven-days': [4, 7],
  'keyboard-1000': [1000, 1000],
  'mouse-500': [380, 500],
  'focus-first': [1, 1],
  'focus-ten': [3, 10],
  'album-weekend': [15000, 15000],
  'workshop-first-save': [1, 1],
  'workshop-first-export': [0, 1],
  'pet-bond-50': [32, 50],
};
const totals = { seconds: 21600, keyPresses: 1000, mouseClicks: 380 };
const data: Summary = {
  enabled: true,
  inputAvailable: true,
  daily: [24, 52, 38, 80, 62, 44, 60].map((minutes, index) => ({
    date: '2026-12-' + (12 + index), seconds: minutes * 60,
    keyPresses: [40, 185, 130, 234, 112, 86, 213][index],
    mouseClicks: [12, 51, 31, 83, 76, 45, 82][index],
  })),
  today: { seconds: 3600, keyPresses: 213, mouseClicks: 82 },
  lastSevenDays: totals,
  allTime: totals,
  achievements: badgeIds.map((id) => {
    const [current, target] = samples[id] ?? [0, 15000];
    return { id, current, target, unlockedOn: current >= target ? '2026-12-18' : null };
  }),
  collection: { 'sauna-yangmeori': 1, 'sauna-desk': 1, 'pingu-shell': 1 },
};
const query = new URLSearchParams(location.search);
if (query.has('allSets')) {
  for (const a of data.achievements) {
    a.unlockedOn = '2026-12-18';
    a.current = a.target;
  }
  data.collection = {};
}
// Opt-in transition fixture. The first poll after the baseline unlocks the picnic set.
let unlock = query.has('unlock') && !query.has('allSets');
function unlockPicnic() {
  const mouse = data.achievements.find((a) => a.id === 'mouse-500')!;
  mouse.current = mouse.target;
  mouse.unlockedOn = '2026-12-19';
}
let loaded = false;

export async function demoUsage(command: string, args?: Record<string, unknown>) {
  if (command === 'get_usage' && loaded && unlock && data.enabled) {
    unlock = false;
    unlockPicnic();
  }
  loaded = true;
  if (command === 'set_usage_enabled') data.enabled = !!args?.enabled;
  if (command === 'clear_usage') {
    for (const a of data.achievements) {
      a.unlockedOn = null;
      a.current = 0;
    }
    totals.seconds = totals.mouseClicks = totals.keyPresses = 0;
    data.today = { ...totals };
    data.daily = [];
  }
  for (const [part, goal] of Object.entries(rewards)) {
    if (data.achievements.some((a) => a.id === goal && a.unlockedOn)) data.collection[part] ??= Date.now();
  }
  return structuredClone(data);
}

export function allRewards(): RewardState {
  return [[...badgeIds], Object.keys(rewards), true];
}

const previewDate = Date.now();
const previewCollection = Object.fromEntries(Object.keys(rewards).map(id => [id, previewDate]));
export function previewSummary(actual: Summary): Summary {
  const today = new Date(previewDate).toISOString().slice(0, 10);
  return {
    ...actual,
    achievements: actual.achievements.map(a => ({ ...a, current: a.target, unlockedOn: a.unlockedOn ?? today })),
    collection: { ...previewCollection, ...actual.collection },
  };
}
