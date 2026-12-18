import { isOnboarded, setOnboarded, UI_STATE_KEYS } from '@/platform/uiState';

export const ONBOARDED_KEY = UI_STATE_KEYS.onboarded;

export function shouldShowOnboarding(): boolean {
  return !isOnboarded();
}

export function resetOnboarding(): void {
  setOnboarded(false);
}
