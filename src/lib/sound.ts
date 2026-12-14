// Synthesizes a subtle, pleasant two-tone notification chime using the Web Audio API.
// Zero external asset failures; respects user gesture unlock.

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function unlockAudioChime() {
  getAudioContext();
}

export function playAlertChime(variant: 'warning' | 'urgent' = 'warning') {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const tones = variant === 'urgent' ? [659.25, 523.25] : [587.33, 440.0]; // E5->C5 or D5->A4

  tones.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + idx * 0.13);

    gain.gain.setValueAtTime(0.0001, now + idx * 0.13);
    gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.13 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.13 + 0.24);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now + idx * 0.13);
    osc.stop(now + idx * 0.13 + 0.26);
  });
}
