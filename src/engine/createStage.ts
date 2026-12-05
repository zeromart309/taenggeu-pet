import type { TaenggeuStage } from './stage';

export async function createStage(
  container: HTMLElement,
  opts: { orbit?: boolean; soundPreferences?: boolean } = {},
): Promise<TaenggeuStage> {
  const { TaenggeuScene } = await import('./scene/TaenggeuScene');
  return new TaenggeuScene(container, opts);
}
