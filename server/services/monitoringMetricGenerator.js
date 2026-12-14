function between(random, min, max) {
  return min + random() * (max - min);
}

function withSpike(random, normalMin, normalMax, spikeMin, spikeMax, chance = 0.05) {
  return random() < chance
    ? between(random, spikeMin, spikeMax)
    : between(random, normalMin, normalMax);
}

function generateMetrics(random = Math.random) {
  return {
    cpuPercent: withSpike(random, 15, 70, 92, 100),
    memoryPercent: withSpike(random, 30, 78, 95, 100),
    storagePercent: withSpike(random, 35, 78, 96, 100, 0.025),
    latencyMs: withSpike(random, 20, 400, 2000, 4000),
    networkInBytesPerSecond: withSpike(random, 100000, 20000000, 80000000, 120000000),
    networkOutBytesPerSecond: withSpike(random, 100000, 20000000, 80000000, 120000000),
    databaseConnections: Math.floor(withSpike(random, 5, 45, 100, 150)),
    databaseQueryLatencyMs: withSpike(random, 5, 180, 800, 1500),
  };
}

module.exports = { generateMetrics };
