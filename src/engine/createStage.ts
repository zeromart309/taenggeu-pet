import type { RenderModeId } from '../state/types';
import type { TaenggeuStage } from './stage';

export async function createStage(
  mode: RenderModeId,
  container: HTMLElement,
  opts: { orbit?: boolean; soundPreferences?: boolean } = {},
): Promise<TaenggeuStage> {
  if (mode === '3d') {
    const { TaenggeuScene } = await import('./scene/TaenggeuScene');
    return new TaenggeuScene(container, opts);
  }
  const { Taenggeu25DScene } = await import('./scene25d/Taenggeu25DScene');
  return new Taenggeu25DScene(container, opts);
}
