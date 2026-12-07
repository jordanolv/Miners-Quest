import { Stack, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Image,
  ImageBackground,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { saveScore } from '~/src/utils/scoreManager';

import blocsData from '~/src/data/bloc';
import toolsData from '~/src/data/tools';
import { rankedApi, ApiError, type Run, type SubmitResult } from '~/src/ranked/api';
import {
  clearIdentity,
  loadIdentity,
  saveIdentity,
  type Identity,
} from '~/src/ranked/identityStore';
import { describeError } from '~/src/ranked/messages';
import { Container } from '~/components/Container';
import {
  MIN_TAP_GAP_MS,
  RANKED_DURATION_MS,
  RANKED_RULES_VERSION,
  blocIndexAt,
  replay,
  toolAt,
  type Tap,
} from '~/shared/ranked';

type Phase =
  | 'loading'
  | 'register'
  | 'starting'
  | 'startError'
  | 'ready'
  | 'playing'
  | 'submitting'
  | 'result'
  | 'submitError';

const READY_MS = 2000;
const PSEUDO_RE = /^[A-Za-z0-9_-]{3,16}$/;
const VISIBLE_BLOCS = 5;

/**
 * Mode classé (règles `ranked-v1`, voir shared/ranked.ts) : graine émise par le serveur,
 * blocs calculés à la demande, journal de taps renvoyé et rejoué côté serveur.
 * Le jeu local (GameScreen) n'est pas modifié ; le record local classé est stocké
 * sous une clé de mode distincte (`ranked-v1`), jamais sous `test`.
 */
export default function RankedGame() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>('loading');
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [pseudoInput, setPseudoInput] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [score, setScore] = useState(0);
  const [index, setIndex] = useState(0);
  const [remainingMs, setRemainingMs] = useState(RANKED_DURATION_MS);
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [wrongFlash, setWrongFlash] = useState(false);

  const tapsRef = useRef<Tap[]>([]);
  const indexRef = useRef(0);
  const scoreRef = useRef(0);
  const startRef = useRef(0);
  const finishedRef = useRef(false);
  const runRef = useRef<Run | null>(null);
  const identityRef = useRef<Identity | null>(null);

  const startRun = useCallback(async (who: Identity) => {
    setPhase('starting');
    setMessage(null);
    try {
      const newRun = await rankedApi.startRun(who);
      tapsRef.current = [];
      indexRef.current = 0;
      scoreRef.current = 0;
      finishedRef.current = false;
      runRef.current = newRun;
      setRun(newRun);
      setIndex(0);
      setScore(0);
      setResult(null);
      setRemainingMs(newRun.durationMs);
      setPhase('ready');
    } catch (error) {
      setMessage(describeError(error));
      setPhase('startError');
    }
  }, []);

  useEffect(() => {
    let active = true;
    loadIdentity().then((stored) => {
      if (!active) return;
      identityRef.current = stored;
      setIdentity(stored);
      if (stored) startRun(stored);
      else setPhase('register');
    });
    return () => {
      active = false;
    };
  }, [startRun]);

  // Décompte « prêt » puis début de la manche.
  useEffect(() => {
    if (phase !== 'ready') return;
    const timer = setTimeout(() => {
      startRef.current = Date.now();
      setPhase('playing');
    }, READY_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  const finish = useCallback(async () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const currentRun = runRef.current;
    const who = identityRef.current;
    if (!currentRun || !who) return;
    setRemainingMs(0);
    setPhase('submitting');
    const taps = tapsRef.current;
    // Record local classé (hors ligne) : calculé avec le même moteur que le serveur.
    const local = replay(currentRun.seed, taps);
    if (local.valid) {
      try {
        await saveScore(RANKED_RULES_VERSION, local.score);
      } catch {
        /* le record local n'est pas bloquant */
      }
    }
    try {
      const submitted = await rankedApi.submit(who, currentRun.runId, taps);
      setResult(submitted);
      setPhase('result');
    } catch (error) {
      setMessage(describeError(error));
      setPhase('submitError');
    }
  }, []);

  // Chronomètre basé sur l'horloge réelle (pas sur un décompte par setTimeout).
  useEffect(() => {
    if (phase !== 'playing') return;
    const timer = setInterval(() => {
      const left = RANKED_DURATION_MS - (Date.now() - startRef.current);
      if (left <= 0) {
        clearInterval(timer);
        finish();
      } else {
        setRemainingMs(left);
      }
    }, 50);
    return () => clearInterval(timer);
  }, [phase, finish]);

  const handleTap = (tool: number) => {
    const currentRun = runRef.current;
    if (phase !== 'playing' || !currentRun) return;
    const t = Date.now() - startRef.current;
    if (t >= RANKED_DURATION_MS) return;
    const last = tapsRef.current[tapsRef.current.length - 1];
    if (last && t - last[1] < MIN_TAP_GAP_MS) return; // le serveur refuserait un écart plus court
    tapsRef.current.push([tool, t]);
    if (tool === toolAt(currentRun.seed, indexRef.current)) {
      indexRef.current += 1;
      scoreRef.current += 1;
      setIndex(indexRef.current);
    } else {
      scoreRef.current = Math.max(0, scoreRef.current - 1);
      setWrongFlash(true);
      setTimeout(() => setWrongFlash(false), 150);
    }
    setScore(scoreRef.current);
  };

  const submitPseudo = async () => {
    const pseudo = pseudoInput.trim();
    if (!PSEUDO_RE.test(pseudo)) {
      setMessage(describeError(new ApiError(400, 'invalid_pseudo')));
      return;
    }
    setMessage(null);
    try {
      const created = await rankedApi.register(pseudo);
      await saveIdentity(created);
      identityRef.current = created;
      setIdentity(created);
      startRun(created);
    } catch (error) {
      setMessage(describeError(error));
    }
  };

  const resetIdentity = async () => {
    await clearIdentity();
    identityRef.current = null;
    setIdentity(null);
    setMessage(null);
    setPhase('register');
  };

  const replayRun = () => identity && startRun(identity);

  const upcoming =
    run && phase !== 'result'
      ? Array.from({ length: VISIBLE_BLOCS }, (_, k) => blocIndexAt(run.seed, index + k))
      : [];

  return (
    <ImageBackground source={require('../../assets/bg.jpg')} style={styles.backgroundImage}>
      <Stack.Screen options={{ title: 'Partie classée' }} />
      <Container>
        <View style={styles.scoreContainer}>
          <View style={styles.scoreBlock}>
            <Text style={styles.numberText} testID="ranked-score">
              {score}
            </Text>
            <Text style={styles.scoreText}>Score</Text>
          </View>
          <View style={styles.scoreBlock}>
            <Text style={styles.numberText} testID="ranked-time">
              {(remainingMs / 1000).toFixed(1)}
            </Text>
            <Text style={styles.scoreText}>Temps</Text>
          </View>
          <View style={styles.scoreBlock}>
            <Text style={styles.pseudoText}>{identity?.pseudo ?? ''}</Text>
            <Text style={styles.scoreText}>Joueur</Text>
          </View>
        </View>

        {(phase === 'playing' || phase === 'ready') && run && (
          <View style={styles.blocsContainer}>
            {upcoming.map((blocIdx, k) => (
              <View
                key={index + k}
                testID={k === 0 ? `ranked-bloc-tool-${toolAt(run.seed, index)}` : undefined}
                style={[styles.block, k === 0 && wrongFlash && styles.blockWrong]}>
                <Image source={blocsData[blocIdx].image} style={styles.bloc} />
              </View>
            ))}
          </View>
        )}

        <View style={styles.buttonsContainer}>
          {toolsData.map((tool: { id: number; slot: number; image: number }) => (
            <TouchableOpacity
              key={tool.id}
              testID={`ranked-tool-${tool.id}`}
              style={[styles.button, styles[`slot${tool.slot}`]]}
              onPress={() => handleTap(tool.id)}>
              <Image source={tool.image} style={styles.toolImage} />
            </TouchableOpacity>
          ))}
        </View>

        {phase !== 'playing' && (
          <View style={styles.overlay}>
            {phase === 'loading' || phase === 'starting' ? (
              <Text style={styles.overlayText}>Connexion au classement…</Text>
            ) : null}

            {phase === 'ready' ? <Text style={styles.overlayText}>Prêt ?</Text> : null}

            {phase === 'register' ? (
              <View style={styles.form}>
                <Text style={styles.overlayText}>Choisis ton pseudo</Text>
                <TextInput
                  testID="ranked-pseudo-input"
                  style={styles.input}
                  value={pseudoInput}
                  onChangeText={setPseudoInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={16}
                  placeholder="3 à 16 caractères"
                  placeholderTextColor="#999"
                />
                <TouchableOpacity
                  testID="ranked-pseudo-ok"
                  style={styles.primary}
                  onPress={submitPseudo}>
                  <Text style={styles.primaryText}>Valider</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  testID="ranked-offline"
                  style={styles.secondary}
                  onPress={() => router.replace('/screens/GameScreen')}>
                  <Text style={styles.primaryText}>Jouer hors classement</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {phase === 'submitting' ? (
              <Text style={styles.overlayText}>Envoi du score…</Text>
            ) : null}

            {phase === 'result' && result ? (
              <View style={styles.form}>
                <Text style={styles.overlayText}>Score : {result.score}</Text>
                <Text style={styles.detail} testID="ranked-result">
                  Record : {result.best} · Rang : {result.rank ?? '–'}
                </Text>
                <Text style={styles.detail}>
                  {result.correct} bons · {result.wrong} erreurs (−1 point chacune)
                </Text>
              </View>
            ) : null}

            {message ? (
              <Text style={styles.error} testID="ranked-message">
                {message}
              </Text>
            ) : null}

            {(phase === 'result' || phase === 'submitError' || phase === 'startError') && (
              <View style={styles.form}>
                {identity && (
                  <TouchableOpacity
                    testID="ranked-again"
                    style={styles.primary}
                    onPress={replayRun}>
                    <Text style={styles.primaryText}>
                      {phase === 'result' ? 'Rejouer (classé)' : 'Réessayer'}
                    </Text>
                  </TouchableOpacity>
                )}
                {phase !== 'result' && (
                  <TouchableOpacity
                    testID="ranked-offline"
                    style={styles.secondary}
                    onPress={() => router.replace('/screens/GameScreen')}>
                    <Text style={styles.primaryText}>Jouer hors classement</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.secondary}
                  onPress={() => router.push('/screens/Leaderboard')}>
                  <Text style={styles.primaryText}>Classement</Text>
                </TouchableOpacity>
                {identity && phase === 'startError' && message?.includes('Identité') ? (
                  <TouchableOpacity style={styles.secondary} onPress={resetIdentity}>
                    <Text style={styles.primaryText}>Nouveau pseudo</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            )}
          </View>
        )}
      </Container>
    </ImageBackground>
  );
}

const styles: { [key: string]: any } = StyleSheet.create({
  backgroundImage: { flex: 1, width: '100%', height: '100%' },
  scoreContainer: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    padding: 20,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    height: 100,
    width: '100%',
  },
  scoreBlock: { flex: 1, alignItems: 'center' },
  scoreText: { fontSize: 18, fontWeight: 'bold', color: '#FFF', marginTop: 5 },
  numberText: { fontSize: 28, fontWeight: 'bold', color: 'rgb(0, 180, 0)' },
  pseudoText: { fontSize: 18, fontWeight: 'bold', color: 'rgb(0, 180, 0)' },
  blocsContainer: { flexDirection: 'column', alignItems: 'center', marginTop: 80 },
  block: { borderWidth: 3, borderColor: 'transparent', borderRadius: 8 },
  blockWrong: { borderColor: 'red' },
  bloc: {
    width: 135,
    height: 135,
    backgroundColor: '#e0e0e0',
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonsContainer: { position: 'absolute', padding: 20, bottom: 40, left: 0, right: 0 },
  button: {
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    borderWidth: 3,
    borderColor: 'rgba(0, 0, 0, 0.5)',
    padding: 10,
    minWidth: 100,
    minHeight: 100,
    borderRadius: 100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  slot1: { position: 'absolute', left: 10, bottom: 130 },
  slot2: { position: 'absolute', right: 10, bottom: 130 },
  slot3: { position: 'absolute', left: 10, bottom: 10 },
  slot4: { position: 'absolute', right: 10, bottom: 10 },
  toolImage: { width: 60, height: 60 },
  overlay: {
    position: 'absolute',
    top: 100,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.8)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  overlayText: { fontSize: 32, fontWeight: 'bold', color: '#FFF', textAlign: 'center' },
  detail: { fontSize: 18, color: '#FFF', textAlign: 'center', marginTop: 8 },
  error: { fontSize: 16, color: '#ffb3b3', textAlign: 'center', marginTop: 12 },
  form: { alignItems: 'center', gap: 12, marginTop: 12, width: '100%' },
  input: {
    backgroundColor: '#FFF',
    borderRadius: 8,
    padding: 12,
    width: '80%',
    fontSize: 18,
  },
  primary: { backgroundColor: 'rgb(0, 180, 0)', padding: 12, borderRadius: 10 },
  secondary: { backgroundColor: 'rgba(255,255,255,0.25)', padding: 12, borderRadius: 10 },
  primaryText: { fontSize: 18, fontWeight: 'bold', color: '#FFF' },
});
