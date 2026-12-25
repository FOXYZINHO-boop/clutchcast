import type { AgentEventType, HighlightBadgeType } from '../../core/types.js';

/**
 * Zero-asset synthetic Web Audio API tactical & pixel-arcade SFX engine.
 * Synthesizes crisp micro-sounds for live playback AND directly into exportable
 * MediaStreamAudioDestinationNode tracks via `playIntoDestination`.
 */
class TacticalSfxEngine {
  private ctx: AudioContext | null = null;
  private outputGain: GainNode | null = null;
  private volume = 100;
  private muted = false;
  private liveAlertsEnabled = false;
  private releasePending = false;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyOutputVolume();
  }

  public getVolume(): number {
    return this.volume;
  }

  public setVolume(percent: number): void {
    if (!Number.isFinite(percent)) return;
    this.volume = Math.max(0, Math.min(100, percent));
    this.applyOutputVolume();
  }

  private applyOutputVolume(): void {
    if (this.outputGain) this.outputGain.gain.value = this.muted ? 0 : this.volume / 100;
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      try {
        this.ctx = new AudioCtx();
        this.outputGain = this.ctx.createGain();
        this.applyOutputVolume();
        this.outputGain.connect(this.ctx.destination);
      } catch {
        this.closeOutput();
        return;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  public setLiveAlertsEnabled(enabled: boolean): void {
    this.liveAlertsEnabled = enabled;
    if (!enabled && this.releasePending) this.closeOutput();
  }

  public release(): void {
    if (this.liveAlertsEnabled && this.ctx) {
      this.releasePending = true;
      return;
    }
    this.closeOutput();
  }

  private closeOutput(): void {
    const ctx = this.ctx;
    this.releasePending = false;
    this.ctx = null;
    this.outputGain = null;
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {});
  }

  private getContext(): AudioContext | null {
    if (this.muted || this.volume === 0) return null;
    this.unlock();
    return this.ctx;
  }

  private scheduleTone(
    ctx: BaseAudioContext,
    dest: AudioNode,
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    volume: number,
    delaySec = 0,
  ): void {
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(40, freqStart), now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durationSec);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + Math.min(0.012, durationSec * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(dest);

    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  private scheduleFilteredNoise(
    ctx: BaseAudioContext,
    dest: AudioNode,
    durationSec: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    volume: number,
    delaySec = 0,
    q = 1.6,
  ): void {
    const sampleRate = ctx.sampleRate || 44100;
    const frameCount = Math.max(128, Math.floor(sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, frameCount, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frameCount; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }

    const now = ctx.currentTime + delaySec;
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.setValueAtTime(q, now);
    filter.frequency.setValueAtTime(Math.max(80, freqStart), now);
    if (freqEnd !== freqStart) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(80, freqEnd), now + durationSec);
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + Math.min(0.02, durationSec * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    src.start(now);
    src.stop(now + durationSec + 0.02);
  }

  private synthesizeHighlight(
    ctx: BaseAudioContext,
    dest: AudioNode,
    badge: HighlightBadgeType,
  ): void {
    if (badge === 'CLUTCH') {
      // Heroic stacked major chord + triumphant octave lift
      this.scheduleTone(ctx, dest, 392.0, 392.0, 0.1, 'triangle', 0.075, 0);
      this.scheduleTone(ctx, dest, 523.25, 523.25, 0.14, 'triangle', 0.08, 0.07);
      this.scheduleTone(ctx, dest, 659.25, 659.25, 0.26, 'sawtooth', 0.055, 0.14);
      this.scheduleTone(ctx, dest, 783.99, 1046.5, 0.34, 'triangle', 0.085, 0.14);
      this.scheduleTone(ctx, dest, 1046.5, 1318.5, 0.28, 'sine', 0.055, 0.22);
    } else if (badge === 'ONE-SHOT') {
      // Slick crisp synth ding + glassy harmonic shimmer
      this.scheduleTone(ctx, dest, 987.77, 987.77, 0.08, 'sine', 0.075, 0);
      this.scheduleTone(ctx, dest, 1318.51, 1318.51, 0.24, 'triangle', 0.085, 0.06);
      this.scheduleTone(ctx, dest, 1975.53, 2093.0, 0.2, 'sine', 0.045, 0.09);
    } else if (badge === 'TOKEN BURN') {
      // Sizzling cash-burn warning buzz + fire crackle
      this.scheduleFilteredNoise(ctx, dest, 0.26, 'bandpass', 2800, 900, 0.07, 0, 1.2);
      this.scheduleTone(ctx, dest, 260, 120, 0.22, 'sawtooth', 0.08, 0);
      this.scheduleTone(ctx, dest, 320, 140, 0.22, 'square', 0.055, 0.09);
    } else {
      // LOOP DETECTED rhythmic amber siren two-tone alert
      this.scheduleTone(ctx, dest, 540, 410, 0.11, 'square', 0.055, 0);
      this.scheduleTone(ctx, dest, 540, 410, 0.14, 'square', 0.055, 0.13);
    }
  }

  private synthesizeEvent(
    ctx: BaseAudioContext,
    dest: AudioNode,
    type: AgentEventType,
    highlight?: HighlightBadgeType,
  ): void {
    if (type === 'HIGHLIGHT' && highlight) {
      this.synthesizeHighlight(ctx, dest, highlight);
      return;
    }

    switch (type) {
      case 'SESSION_START':
        this.scheduleTone(ctx, dest, 440, 880, 0.12, 'sine', 0.055, 0);
        this.scheduleTone(ctx, dest, 660, 1320, 0.14, 'triangle', 0.045, 0.06);
        break;
      case 'USER_PROMPT':
        // Crisp command-reception alert chime (two-note lock-on + bright sparkle)
        this.scheduleTone(ctx, dest, 659.25, 783.99, 0.075, 'triangle', 0.06, 0);
        this.scheduleTone(ctx, dest, 987.77, 1046.5, 0.12, 'triangle', 0.065, 0.055);
        this.scheduleTone(ctx, dest, 1318.51, 1318.51, 0.11, 'sine', 0.04, 0.09);
        break;
      case 'FILE_READ':
        this.scheduleTone(ctx, dest, 920, 1180, 0.045, 'sine', 0.035);
        break;
      case 'FILE_EDIT':
      case 'FILE_CREATE':
        this.scheduleTone(ctx, dest, 540, 760, 0.065, 'triangle', 0.055);
        this.scheduleTone(ctx, dest, 880, 940, 0.05, 'sine', 0.04, 0.04);
        break;
      case 'FILE_DELETE':
        this.scheduleTone(ctx, dest, 420, 220, 0.09, 'sawtooth', 0.045);
        break;
      case 'PANIC_DELETE':
        // Rapid descending shred / erase ticks
        for (let i = 0; i < 5; i += 1) {
          const f = 540 - i * 80;
          this.scheduleTone(ctx, dest, f, f * 0.72, 0.042, 'sawtooth', 0.06, i * 0.045);
        }
        this.scheduleFilteredNoise(ctx, dest, 0.18, 'highpass', 1600, 700, 0.045, 0.02, 1.0);
        break;
      case 'SUBAGENT_SPAWN':
        // Sci-fi portal whoosh + rising crystalline chime
        this.scheduleFilteredNoise(ctx, dest, 0.22, 'bandpass', 420, 2600, 0.065, 0, 2.2);
        this.scheduleTone(ctx, dest, 523.25, 783.99, 0.09, 'sine', 0.06, 0.04);
        this.scheduleTone(ctx, dest, 783.99, 1046.5, 0.14, 'triangle', 0.065, 0.1);
        break;
      case 'SUBAGENT_WORK':
        this.scheduleTone(ctx, dest, 740, 880, 0.04, 'sine', 0.025);
        break;
      case 'SUBAGENT_RETURN':
        // Reverse sparkle chime
        this.scheduleTone(ctx, dest, 1046.5, 783.99, 0.08, 'triangle', 0.055, 0);
        this.scheduleTone(ctx, dest, 783.99, 587.33, 0.11, 'sine', 0.05, 0.06);
        break;
      case 'WEB_SEARCH':
        // Crisp radar sonar ping + high echo
        this.scheduleTone(ctx, dest, 1320, 1320, 0.14, 'sine', 0.055, 0);
        this.scheduleTone(ctx, dest, 1760, 1720, 0.16, 'sine', 0.032, 0.09);
        break;
      case 'MCP_CALL':
        // Electronic plug-in arpeggio
        this.scheduleTone(ctx, dest, 440, 440, 0.05, 'square', 0.035, 0);
        this.scheduleTone(ctx, dest, 659.25, 659.25, 0.055, 'triangle', 0.05, 0.045);
        this.scheduleTone(ctx, dest, 880, 932.33, 0.09, 'sine', 0.055, 0.09);
        break;
      case 'OVERHEAT':
        // Filtered white-noise steam hiss + urgent double warning beep
        this.scheduleFilteredNoise(ctx, dest, 0.34, 'bandpass', 2600, 1100, 0.08, 0, 1.8);
        this.scheduleTone(ctx, dest, 880, 840, 0.07, 'square', 0.05, 0.04);
        this.scheduleTone(ctx, dest, 880, 840, 0.08, 'square', 0.05, 0.16);
        break;
      case 'COMMAND_RUN':
        this.scheduleTone(ctx, dest, 320, 440, 0.05, 'square', 0.025);
        break;
      case 'TEST_PASS':
        this.scheduleTone(ctx, dest, 523.25, 523.25, 0.09, 'triangle', 0.07, 0);
        this.scheduleTone(ctx, dest, 659.25, 659.25, 0.09, 'triangle', 0.07, 0.07);
        this.scheduleTone(ctx, dest, 783.99, 1046.5, 0.18, 'triangle', 0.08, 0.14);
        break;
      case 'BIG_BUILD_WIN':
        // Fireworks pop + triumphant fanfare
        this.scheduleFilteredNoise(ctx, dest, 0.11, 'bandpass', 1800, 320, 0.09, 0, 0.9);
        this.scheduleFilteredNoise(ctx, dest, 0.1, 'bandpass', 2200, 420, 0.075, 0.12, 1.0);
        this.scheduleTone(ctx, dest, 523.25, 523.25, 0.09, 'triangle', 0.075, 0.04);
        this.scheduleTone(ctx, dest, 659.25, 659.25, 0.09, 'triangle', 0.075, 0.11);
        this.scheduleTone(ctx, dest, 783.99, 783.99, 0.11, 'sawtooth', 0.05, 0.18);
        this.scheduleTone(ctx, dest, 1046.5, 1046.5, 0.3, 'triangle', 0.09, 0.25);
        break;
      case 'TEST_FAIL':
      case 'ERROR':
        // Electric shock buzz + descending zap
        this.scheduleTone(ctx, dest, 210, 95, 0.16, 'sawtooth', 0.075, 0);
        this.scheduleTone(ctx, dest, 165, 82, 0.18, 'square', 0.055, 0.05);
        this.scheduleFilteredNoise(ctx, dest, 0.12, 'highpass', 2400, 1200, 0.045, 0, 1.4);
        break;
      case 'SESSION_END':
        this.scheduleTone(ctx, dest, 440, 660, 0.14, 'triangle', 0.06, 0);
        this.scheduleTone(ctx, dest, 660, 880, 0.22, 'sine', 0.06, 0.1);
        break;
      default:
        break;
    }
  }

  public playForEvent(type: AgentEventType, highlight?: HighlightBadgeType): void {
    const ctx = this.getContext();
    if (!ctx || !this.outputGain) return;
    this.releasePending = false;
    this.synthesizeEvent(ctx, this.outputGain, type, highlight);
  }

  public playHighlight(badge: HighlightBadgeType): void {
    const ctx = this.getContext();
    if (!ctx || !this.outputGain) return;
    this.releasePending = false;
    this.synthesizeHighlight(ctx, this.outputGain, badge);
  }

  public playLiveAlert(): void {
    if (this.muted || this.volume === 0 || this.ctx?.state !== 'running' || !this.outputGain) return;
    this.synthesizeEvent(this.ctx, this.outputGain, 'FILE_READ');
  }

  /**
   * Synthesize an event SFX directly into an arbitrary Web Audio destination
   * (e.g. MediaStreamAudioDestinationNode during 16:9 / 9:16 video clip export).
   */
  public playIntoDestination(
    dest: AudioNode,
    ctx: AudioContext,
    type: AgentEventType,
    highlight?: HighlightBadgeType,
  ): void {
    try {
      this.synthesizeEvent(ctx, dest, type, highlight);
    } catch {
      // Never abort video export if an audio context rejects scheduling
    }
  }
}

export const sfxEngine = new TacticalSfxEngine();
