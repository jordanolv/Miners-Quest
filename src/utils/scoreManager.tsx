import AsyncStorage from '@react-native-async-storage/async-storage';

const SCORE_KEY = 'game_scores';

// Les lectures/écritures passent par une file unique : getScores attend les saveScore
// en cours (retour immédiat à l'accueil) et deux sauvegardes ne se marchent pas dessus.
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task, task);
  queue = result.catch(() => undefined);
  return result;
}

export function saveScore(mode: string, newScore: number): Promise<boolean> {
  return enqueue(() => saveScoreNow(mode, newScore));
}

async function saveScoreNow(mode: string, newScore: number): Promise<boolean> {
  try {
    const scoresJson = await AsyncStorage.getItem(SCORE_KEY);
    const scores = scoresJson ? JSON.parse(scoresJson) : {};

    const bestScore = scores[mode] ?? 0;
    if (newScore > bestScore) {
      scores[mode] = newScore;
      await AsyncStorage.setItem(SCORE_KEY, JSON.stringify(scores));
      return true;
    }
    return false;
  } catch (error) {
    console.error('Failed to save score:', error);
    throw error;
  }
}

export function getScores(): Promise<Record<string, number> | null> {
  return enqueue(getScoresNow);
}

async function getScoresNow(): Promise<Record<string, number> | null> {
  try {
    const scoresJson = await AsyncStorage.getItem(SCORE_KEY);
    return scoresJson ? JSON.parse(scoresJson) : null;
  } catch (error) {
    console.error('Failed to retrieve scores:', error);
    return null;
  }
}
