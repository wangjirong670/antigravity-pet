import type { PetBridgeApi } from './index';

declare global {
  interface Window {
    petApi: PetBridgeApi;
  }
}

export {};
