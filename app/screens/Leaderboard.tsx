import { Stack, useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

import { rankedApi, type LeaderboardEntry, type Me } from '~/app/ranked/api';
import { loadIdentity } from '~/app/ranked/identityStore';
import { describeError } from '~/app/ranked/messages';
import { Container } from '~/components/Container';

/** Classement global (top 50) : pseudo, record, rang. Public, sans identifiant. */
export default function Leaderboard() {
  const [entries, setEntries] = useState<LeaderboardEntry[] | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const board = await rankedApi.leaderboard();
      setEntries(board.entries);
      const identity = await loadIdentity();
      setMe(identity ? await rankedApi.me(identity).catch(() => null) : null);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  return (
    <Container>
      <Stack.Screen options={{ title: 'Classement' }} />
      {loading ? <ActivityIndicator style={styles.spacer} /> : null}
      {error ? (
        <View style={styles.spacer}>
          <Text style={styles.error} testID="leaderboard-error">
            {error}
          </Text>
          <TouchableOpacity style={styles.retry} onPress={load}>
            <Text style={styles.retryText}>Réessayer</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {me ? (
        <Text style={styles.me} testID="leaderboard-me">
          Toi : {me.pseudo} · record {me.best} · rang {me.rank ?? '–'}
        </Text>
      ) : null}
      {entries && entries.length === 0 && !error ? (
        <Text style={styles.empty}>Aucun score pour l’instant : sois le premier !</Text>
      ) : null}
      <FlatList
        data={entries ?? []}
        keyExtractor={(item) => String(item.rank)}
        renderItem={({ item }) => (
          <View
            style={[styles.row, me?.pseudo === item.pseudo && styles.rowMe]}
            testID={`leaderboard-row-${item.rank}`}>
            <Text style={styles.rank}>{item.rank}</Text>
            <Text style={styles.pseudo}>{item.pseudo}</Text>
            <Text style={styles.best}>{item.best}</Text>
          </View>
        )}
      />
    </Container>
  );
}

const styles = StyleSheet.create({
  spacer: { marginTop: 20 },
  error: { color: '#b00020', textAlign: 'center', fontSize: 16 },
  retry: {
    alignSelf: 'center',
    marginTop: 12,
    backgroundColor: '#6366F1',
    padding: 10,
    borderRadius: 8,
  },
  retryText: { color: '#FFF', fontWeight: 'bold' },
  me: { fontSize: 16, fontWeight: 'bold', textAlign: 'center', marginVertical: 12 },
  empty: { textAlign: 'center', marginTop: 20, fontSize: 16 },
  row: {
    flexDirection: 'row',
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#ccc',
  },
  rowMe: { backgroundColor: '#eef' },
  rank: { width: 48, fontWeight: 'bold' },
  pseudo: { flex: 1 },
  best: { width: 60, textAlign: 'right', fontWeight: 'bold' },
});
