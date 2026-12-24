import { createContext, useContext } from 'react';

/**
 * Where popups go: into the player's own element. Shown full screen it hides
 * everything else, and its colours hold only inside it.
 */
export const PopupsContext = createContext<HTMLElement | null>(null);

export const usePopups = () => useContext(PopupsContext) ?? undefined;
