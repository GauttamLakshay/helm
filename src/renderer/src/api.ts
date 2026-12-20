import type { HelmAPI } from '@shared/ipc';

declare global {
  interface Window {
    helm?: HelmAPI;
  }
}

export function getBridgeAPI(): HelmAPI {
  if (!window.helm) {
    throw new Error(
      'Helm desktop IPC bridge is unavailable. Launch inside Electron (npm run dev / npm start).'
    );
  }
  return window.helm;
}

export function hasBridgeAPI(): boolean {
  return Boolean(window.helm);
}
