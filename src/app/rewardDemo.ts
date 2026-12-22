// Web DEV only. No IPC, statistics or persisted collection.
import type { Summary } from './usageSettings';
import { badgeIds } from './badges';
import { pendingParts } from './rewardState';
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
  daily: [],
  today: totals,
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
let fault = query.get('fault');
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
  }
  if (command === 'update_collection') {
    if (args?.clear) data.collection = {};
    else {
      const once = fault;
      fault = null;
      if (once === 'fail') throw new Error('Simulated failure');
      const goal = args?.achievementId;
      if (typeof goal !== 'string') throw 'reward_list_changed';
      const [first] = pendingParts(data, rewards, goal);
      if (once === 'changed' && first) data.collection[first] = Date.now();
      const pending = pendingParts(data, rewards, goal);
      const ids = args?.expectedParts;
      if (
        !pending.length ||
        !Array.isArray(ids) ||
        ids.length !== pending.length ||
        !pending.every((id) => ids.includes(id))
      ) {
        throw 'reward_list_changed';
      }
      for (const key of pending) data.collection[key] = Date.now();
      if (once === 'timeout') await new Promise((resolve) => setTimeout(resolve, 9000));
    }
  }
  return structuredClone(data);
}
