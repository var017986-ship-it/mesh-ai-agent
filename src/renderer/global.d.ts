import type { ElectronBridgeApi } from '../shared/ipc';

declare global {
  interface Window {
    meshApi: ElectronBridgeApi;
  }
}

export {};
