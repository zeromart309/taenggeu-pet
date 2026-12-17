import type { PermissionStatus } from '../state/types';

export type MacTarget = 'input_monitoring' | 'accessibility';

export function permissionView(status: PermissionStatus, target: MacTarget, enabled: boolean) {
  const input = target === 'input_monitoring';
  const allowed = input ? status.ready : status.accessibility;
  const asked = input ? status.askedInput : status.askedAx;
  return {
    label: input ? 'inputMonitoring' : 'accessibility',
    message: !status.bundled ? 'permissionBundle'
      : allowed ? input && enabled && !status.hookActive ? 'permissionRestart'
        : input ? 'listenAvailable' : 'granted'
      : asked ? 'permissionRetry' : 'notGranted',
    button: allowed || asked ? 'openSystem' : 'grant',
    allowed,
  };
}
