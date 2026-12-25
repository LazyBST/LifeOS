import 'server-only';
import { getUiState, setUiState } from './uistate';

const KEY = 'calendar-hide-linked-habits';
/** Should the calendar draw only the task when one counts for a habit that day? On unless it was switched off. */
export const hideLinkedHabits = async (): Promise<boolean> => (await getUiState<unknown>(KEY).catch(() => null)) !== false;
export const setHideLinkedHabits = (on: boolean): Promise<void> => setUiState(KEY, on);
