import { useEffect } from 'react';

/**
 * Musique de fond du Pac-Man (arcade classique), synthétisée dans le
 * navigateur via la Web Audio API — aucun fichier audio à charger.
 * Boucle chiptune originale (deux voix : carré + triangle).
 */

const NOTE_SEMIS: Record<string, number> = {
    C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11,
};

function noteFreq(note: string): number {
    const m = /^([A-G]#?)(\d)$/.exec(note);
    if (!m) return 440;
    const midi = (Number(m[2]) + 1) * 12 + (NOTE_SEMIS[m[1]] ?? 0);
    return 440 * Math.pow(2, (midi - 69) / 12);
}

function playNote(ctx: AudioContext, note: string, when: number, dur: number) {
    const f = noteFreq(note);
    const voices: [OscillatorType, number, number][] = [
        ['square', 1, 0.028],
        ['triangle', 0.5, 0.018],
    ];
    for (const [type, mult, gain] of voices) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = type;
        osc.frequency.value = f * mult;
        g.gain.setValueAtTime(0.0001, when);
        g.gain.linearRampToValueAtTime(gain, when + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, when + Math.max(0.06, dur * 0.9));
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(when);
        osc.stop(when + Math.max(0.07, dur * 0.95));
    }
}

// Boucle originale de 16 temps (note, durée en temps), style arcade.
const MELODY: [string, number][] = [
    ['C5', 1], ['E5', 1], ['G5', 1], ['C6', 1],
    ['A5', 1], ['G5', 1], ['E5', 1], ['C5', 1],
    ['D5', 1], ['F5', 1], ['A5', 1], ['D6', 1],
    ['B5', 1], ['A5', 1], ['F5', 1], ['D5', 1],
    ['E5', 1], ['G5', 1], ['B5', 1], ['E6', 1],
    ['C6', 1], ['B5', 1], ['G5', 1], ['E5', 1],
    ['F5', 1], ['A5', 1], ['C6', 1], ['F6', 1],
    ['D6', 1], ['C6', 1], ['A5', 1], ['F5', 1],
];

let SHARED_AUDIO: AudioContext | null = null;

function getAudioCtx(): AudioContext | null {
    if (!SHARED_AUDIO) {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AC) return null;
        SHARED_AUDIO = new AC();
    }
    SHARED_AUDIO.resume().catch(() => null);
    return SHARED_AUDIO;
}

/** Débloque l'audio sur un geste utilisateur (politique des navigateurs). */
export function unlockPacmanAudio() {
    getAudioCtx();
}

export function usePacmanMusic(active: boolean) {
    useEffect(() => {
        if (!active) return;
        const ctx = getAudioCtx();
        if (!ctx) return;

        const BEAT = 0.15;
        let stopped = false;
        let when = ctx.currentTime + 0.12;
        let idx = 0;
        let timer: number | null = null;

        const schedule = () => {
            if (stopped) return;
            while (when < ctx.currentTime + 1.5) {
                const [note, len] = MELODY[idx % MELODY.length];
                const dur = len * BEAT;
                playNote(ctx, note, when, dur);
                when += dur;
                idx += 1;
            }
            timer = window.setTimeout(schedule, 300);
        };
        schedule();

        return () => {
            stopped = true;
            if (timer) window.clearTimeout(timer);
        };
    }, [active]);
}
