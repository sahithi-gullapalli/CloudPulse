function createMonitoringScheduler({ engine, intervalMs = 30000, logger = console }) {
  if (!engine || typeof engine.evaluateEnabledServices !== 'function') {
    throw new Error('Monitoring scheduler requires an evaluation engine');
  }
  if (!Number.isInteger(intervalMs) || intervalMs < 1) {
    throw new Error('Monitoring interval must be a positive integer');
  }

  let started = false;
  let stopped = false;
  let timer;
  let inFlight;

  async function run() {
    timer = undefined;
    if (stopped) return;

    inFlight = (async () => {
      try {
        await engine.evaluateEnabledServices();
      } catch (err) {
        logger.error('Monitoring evaluation failed:', err);
      } finally {
        inFlight = undefined;
        if (!stopped) timer = setTimeout(run, intervalMs);
      }
    })();

    await inFlight;
  }

  function start() {
    if (started || stopped) return;
    started = true;
    timer = setTimeout(run, 0);
  }

  async function stop() {
    if (stopped) {
      if (inFlight) await inFlight;
      return;
    }
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (inFlight) await inFlight;
  }

  return { start, stop };
}

module.exports = { createMonitoringScheduler };
