import { invoke } from '@tauri-apps/api/core';
import type { TaenggeuStage } from '../engine/stage';

type Regions = number[][][];
export function mountPetHit(scene: TaenggeuStage) {
  let outlines: Regions = [];
  let previous: Regions = [];
  let scheduled: number | undefined;
  const controls = '.welcome-card,.welcome button,.focus-timer,.focus-message,.now-playing,.unlock-pill,.pet-resize,.pet-size-done';
  const normalize = (points: number[][]) => points.map(([x,y]) => [x / innerWidth, y / innerHeight]);
  function publish() {
    scheduled = undefined;
    if (!outlines.length) return;
    const regions = [...outlines];
    for (const element of document.querySelectorAll<HTMLElement>(controls)) {
      const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
      if (width && height && getComputedStyle(element).pointerEvents !== 'none') {
        regions.push(normalize([[left,top],[right,top],[right,bottom],[left,bottom]]));
      }
    }
    if (regions.length === previous.length && regions.every((polygon, i) =>
      polygon.length === previous[i].length && polygon.every(([x,y], j) =>
        Math.abs(x - previous[i][j][0]) * innerWidth < 2 &&
        Math.abs(y - previous[i][j][1]) * innerHeight < 2))) return;
    previous = regions;
    void invoke('pet_regions', { regions }).catch(error => { previous = []; console.error(error); });
  }
  function schedule() {
    scheduled ??= requestAnimationFrame(publish);
  }
  scene.onOutlines = shapes => {
    if (!shapes.length) return;
    outlines = shapes.map(normalize);
    schedule();
  };
  const observer = new MutationObserver(schedule);
  const size = new ResizeObserver(schedule);
  for (const el of document.querySelectorAll(controls + ',.welcome')) {
    observer.observe(el, { attributes: true, attributeFilter: ['hidden', 'class', 'style'] });
    size.observe(el);
  }
  window.addEventListener('resize', schedule);
  return (active: boolean) => {
    if (active && outlines.length) {
      const points = outlines.flat();
      const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
      const style = document.documentElement.style;
      for (const [key, value] of Object.entries({
        left: Math.min(...xs), right: 1 - Math.max(...xs),
        top: Math.min(...ys), bottom: 1 - Math.max(...ys),
      })) style.setProperty('--pet-' + key, Math.max(0, value) * 100 + '%');
    }
    // The grips appear under a potentially stationary pointer. Publish their
    // addition/removal in this task instead of waiting for a scene frame.
    if (scheduled !== undefined) cancelAnimationFrame(scheduled);
    publish();
  };
}
