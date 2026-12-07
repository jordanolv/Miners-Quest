import React, { useCallback, useState } from 'react';
import { Text, View, StyleSheet } from 'react-native';
import { Link, useFocusEffect } from 'expo-router';

import { Button } from '~/components/Button';
import { Container } from '~/components/Container';
import { ScreenContent } from '~/components/ScreenContent';
import { rankedEnabled } from '~/app/ranked/config';
import { getScores } from '~/app/utils/scoreManager'; // Assurez-vous que le chemin est correct

export default function Home() {
  const [bestScore, setBestScore] = useState(0);

  // Relit le record à chaque retour sur l'accueil (l'écran reste monté sous la pile de navigation)
  useFocusEffect(
    useCallback(() => {
      let active = true;
      getScores().then((scores) => {
        if (active) setBestScore(scores?.['test'] ?? 0);
      });
      return () => {
        active = false;
      };
    }, [])
  );

  return (
    <Container>
      <Text style={styles.title}>Miner's Quest</Text>
      <Link href={{ pathname: '/screens/GameScreen', params: { name: 'Dan' } }} asChild>
        <Button title="Jouer" />
      </Link>

      {rankedEnabled ? (
        <>
          <Link href="/screens/RankedGame" asChild>
            <Button title="Partie classée" />
          </Link>
          <Link href="/screens/Leaderboard" asChild>
            <Button title="Classement" />
          </Link>
        </>
      ) : null}

      <Text style={styles.score}>Meilleur Score: {bestScore}</Text>
    </Container>
  );
}

const styles = StyleSheet.create({
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    textAlign: 'center',
    marginVertical: 20,
  },
  score: {
    fontSize: 20,
    textAlign: 'center',
    marginTop: 10,
    marginBottom: 20,
  },
});
