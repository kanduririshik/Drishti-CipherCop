/**
 * High-frequency command alarm synthesizer using the browser Web Audio API.
 * Produces an unmistakable dual-tone high-frequency pulse loop (2600 Hz / 3400 Hz)
 * that continues uninterrupted until stop() is called after operator acknowledgment.
 */

class HighFrequencyAlarmEngine {
  private ctx: AudioContext | null = null;
  private timerId: number | null = null;
  private isPlaying = false;
  private muted = false;
  private generation = 0;
  private step = 0;
  private activeNodes: Set<OscillatorNode> = new Set();

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    return this.ctx;
  }

  public async unlock(): Promise<boolean> {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    return ctx.state === "running";
  }

  public getAudioState(): AudioContextState | "unsupported" {
    const ctx = this.ensureContext();
    return ctx ? ctx.state : "unsupported";
  }

  public getIsPlaying(): boolean {
    return this.isPlaying;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.stop();
    }
  }

  private playPulse(): void {
    if (this.muted || !this.isPlaying) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== "running") return;

    const now = ctx.currentTime;
    const freqPrimary = this.step % 2 === 0 ? 2850 : 3450;
    const freqHarmonic = this.step % 2 === 0 ? 3150 : 3800;
    this.step += 1;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();

    osc1.type = "square";
    osc1.frequency.setValueAtTime(freqPrimary, now);

    osc2.type = "sawtooth";
    osc2.frequency.setValueAtTime(freqHarmonic, now);

    // Crisp envelope to maximize high-frequency audibility without speaker click
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.22, now + 0.02);
    gain.gain.setValueAtTime(0.22, now + 0.24);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);

    this.activeNodes.add(osc1);
    this.activeNodes.add(osc2);
    osc1.onended = () => {
      this.activeNodes.delete(osc1);
      try {
        osc1.disconnect();
      } catch {
        // ignore
      }
    };
    osc2.onended = () => {
      this.activeNodes.delete(osc2);
      try {
        osc2.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
    };

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.35);
    osc2.stop(now + 0.35);
  }

  public async start(): Promise<boolean> {
    if (this.muted) return false;
    const myGen = this.generation;
    const unlocked = await this.unlock();
    if (this.muted || myGen !== this.generation) {
      return false;
    }
    if (this.isPlaying && this.timerId !== null) {
      if (unlocked) this.playPulse();
      return unlocked;
    }
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.isPlaying = true;
    this.step = 0;
    if (unlocked) {
      this.playPulse();
    }
    this.timerId = window.setInterval(() => {
      if (!this.isPlaying || this.muted || myGen !== this.generation) return;
      this.unlock().then((ok) => {
        if (ok && this.isPlaying && !this.muted && myGen === this.generation) {
          this.playPulse();
        }
      });
    }, 450);
    return unlocked;
  }

  public stop(): void {
    this.generation += 1;
    this.isPlaying = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    for (const osc of Array.from(this.activeNodes)) {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeNodes.clear();
  }
}

export const alarmAudio = new HighFrequencyAlarmEngine();
