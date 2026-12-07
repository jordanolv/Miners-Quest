/**
 * URL de l'API du classement (EXPO_PUBLIC_API_URL, injectée à la compilation par Expo).
 * Absente ou vide : le classement est désactivé et l'appli se comporte comme avant.
 */
const raw = (process.env.EXPO_PUBLIC_API_URL ?? '').trim().replace(/\/+$/, '');

export const API_URL: string | null = raw.length > 0 ? raw : null;
export const rankedEnabled = API_URL !== null;
