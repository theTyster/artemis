// build-and-test-state-lock.ts — in-process Mutex for serializing build/test calls
// across concurrent pipelines.
//
// Replaces the bash `mkdir` lock from benchmark.sh.
// Uses a simple Promise-chain queue so concurrent pipeline steps
// that share test state wait their turn without polling.

export class Mutex {
  private _queue: Array<() => void> = [];
  private _locked = false;

  async acquire(): Promise<() => void> {
    return new Promise((resolve) => {
      const tryAcquire = () => {
        if (!this._locked) {
          this._locked = true;
          resolve(this._release.bind(this));
        } else {
          this._queue.push(tryAcquire);
        }
      };
      tryAcquire();
    });
  }

  private _release() {
    const next = this._queue.shift();
    if (next) {
      next();
    } else {
      this._locked = false;
    }
  }

  /**
   * Run fn while holding the lock.
   * Automatically releases on completion or error.
   */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    const release = await this.acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

// Singleton lock — serializes build+test runs across concurrent pipelines.
// Both treatment and control pipelines import this.
export const buildAndTestStateLock = new Mutex();
