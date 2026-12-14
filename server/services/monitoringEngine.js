const mongoose = require('mongoose');
const Activity = require('../models/Activity');
const Alert = require('../models/Alert');
const Incident = require('../models/Incident');
const MonitoringCheck = require('../models/MonitoringCheck');
const MonitoringConfig = require('../models/MonitoringConfig');
const MonitoringEpisode = require('../models/MonitoringEpisode');
const Service = require('../models/Service');
const User = require('../models/User');
const { SYSTEM_ACTOR_EMAIL } = require('../config/db');
const { generateMetrics } = require('./monitoringMetricGenerator');

const METRIC_SEVERITIES = { degraded: 'high', down: 'critical' };
const MAX_DUPLICATE_RETRIES = 3;

function evaluateThresholds(metrics, thresholds) {
  const evaluations = [];
  let healthResult = 'operational';
  const breaches = [];

  for (const metricName of MonitoringCheck.METRIC_NAMES) {
    const observedValue = metrics[metricName];
    for (const level of ['degraded', 'down']) {
      const threshold = thresholds[metricName][level];
      const breached = observedValue >= threshold;
      evaluations.push({
        metricName,
        level,
        observedValue,
        threshold,
        comparator: 'gte',
        breached,
      });
      if (breached && level === 'down') healthResult = 'down';
      else if (breached && healthResult === 'operational') healthResult = 'degraded';
    }

    const down = thresholds[metricName].down;
    const degraded = thresholds[metricName].degraded;
    if (observedValue >= degraded) {
      const level = observedValue >= down ? 'down' : 'degraded';
      breaches.push({
        metricName,
        observedValue,
        configuredThreshold: thresholds[metricName][level],
        level,
      });
    }
  }

  return { evaluations, healthResult, breaches };
}

function incidentDescription(service, breaches) {
  const summary = breaches
    .map(({ metricName, observedValue, configuredThreshold }) =>
      `${metricName}=${observedValue} (threshold ${configuredThreshold})`)
    .join(', ');
  return `Simulated monitoring detected a service outage. Threshold breaches: ${summary}.`;
}

function isDuplicateKey(err) {
  return err && err.code === 11000;
}

async function ensureEpisode({ service, check, breaches, actor, session, now }) {
  let episode = await MonitoringEpisode.findOne({ service: service._id, state: 'active' })
    .session(session);
  if (episode) return episode;

  const existingAlert = await Alert.findOne({
    service: service._id,
    status: { $in: ['active', 'acknowledged'] },
    resolvedAt: { $exists: false },
    incident: { $exists: true },
  }).session(session);
  let incident;

  if (existingAlert) {
    incident = await Incident.findById(existingAlert.incident).session(session);
  }

  if (!incident || incident.status === 'resolved' || incident.status === 'closed') {
    incident = new Incident({
      title: `${service.name} monitoring alert`,
      description: incidentDescription(service, breaches),
      severity: breaches.some((breach) => breach.level === 'down') ? 'critical' : 'high',
      category: 'availability',
      service: service._id,
      reportedBy: actor._id,
      status: 'open',
    });
    await incident.save({ session });
    await Activity.create(
      [{
        action: 'incident_created',
        incident: incident._id,
        actor: actor._id,
        message: `Monitoring detected an outage for "${service.name}"`,
      }],
      { session }
    );
  }

  episode = new MonitoringEpisode({
    service: service._id,
    incident: incident._id,
    state: 'active',
    startedAt: now,
    lastCheckAt: check.timestamp,
  });
  await episode.save({ session });
  return episode;
}

async function applyCheck({ service, config, check, breaches, actor, session, now }) {
  let episode;

  if (breaches.length) {
    config.healthyCheckCount = 0;
    episode = await ensureEpisode({
      service,
      check,
      breaches,
      actor,
      session,
      now,
    });
    episode.healthyCheckCount = 0;
    episode.lastCheckAt = check.timestamp;
    await episode.save({ session });

    for (const breach of breaches) {
      const activeFilter = {
        service: service._id,
        metricName: breach.metricName,
        resolvedAt: { $exists: false },
      };
      let alert = await Alert.findOne(activeFilter).session(session);
      if (!alert) {
        alert = new Alert({
          ...breach,
          service: service._id,
          monitoringCheck: check._id,
          source: 'simulated',
          severity: METRIC_SEVERITIES[breach.level],
          status: 'active',
          incident: episode.incident,
          episode: episode._id,
        });
        await alert.save({ session });
      } else {
        alert.observedValue = breach.observedValue;
        alert.configuredThreshold = breach.configuredThreshold;
        alert.severity = METRIC_SEVERITIES[breach.level];
        alert.incident = episode.incident;
        alert.episode = episode._id;
        await alert.save({ session });
      }
    }

    service.healthStatus = check.healthResult;
    return { check, episode, healthStatus: service.healthStatus };
  }

  episode = await MonitoringEpisode.findOne({
    service: service._id,
    state: 'active',
  }).session(session);
  config.healthyCheckCount = Math.min(config.healthyCheckCount + 1, 2);
  config.lastProcessedAt = check.timestamp;
  if (episode) {
    episode.healthyCheckCount = config.healthyCheckCount;
    episode.lastCheckAt = check.timestamp;
  }

  if (config.healthyCheckCount >= 2) {
    service.healthStatus = 'operational';
    if (episode) {
      episode.healthyCheckCount = 2;
      episode.state = 'recovered';
      episode.recoveredAt = now;
      episode.lastCheckAt = check.timestamp;
      await episode.save({ session });
      await Alert.updateMany(
        {
          episode: episode._id,
          status: { $in: ['active', 'acknowledged'] },
          resolvedAt: { $exists: false },
        },
        {
          $set: {
            status: 'resolved',
            resolvedAt: now,
            resolvedBy: actor._id,
          },
        },
        { session }
      );
    }
    config.healthyCheckCount = 0;
  } else if (episode) {
    await episode.save({ session });
  }

  return { check, episode: null, healthStatus: service.healthStatus };
}

function createMonitoringEngine(options = {}) {
  const metricGenerator = options.generateMetrics || generateMetrics;
  const startSession = options.startSession || (() => mongoose.startSession());

  async function evaluateService(serviceId, evaluationOptions = {}) {
    const now = evaluationOptions.timestamp || new Date();
    const metrics = evaluationOptions.metrics || metricGenerator();

    for (let attempt = 0; attempt <= MAX_DUPLICATE_RETRIES; attempt += 1) {
      const session = await startSession();
      try {
        let result;
        await session.withTransaction(async () => {
          const service = await Service.findOne({ _id: serviceId, isActive: true }).session(session);
          const config = await MonitoringConfig.findOne({
            service: serviceId,
            enabled: true,
          }).session(session);
          if (!service || !config) {
            result = { skipped: true };
            return;
          }

          const actor = await User.findOne({
            email: SYSTEM_ACTOR_EMAIL,
            isSystem: true,
            role: 'viewer',
          }).session(session);
          if (!actor) throw new Error('Monitoring system actor is not provisioned');

          const evaluation = evaluateThresholds(metrics, config.thresholds);
          const [check] = await MonitoringCheck.create(
            [{
              service: service._id,
              timestamp: now,
              source: 'simulated',
              metrics,
              configVersion: config.version,
              healthResult: evaluation.healthResult,
              thresholdEvaluations: evaluation.evaluations,
            }],
            { session }
          );
          const outcome = await applyCheck({
            service,
            config,
            check,
            breaches: evaluation.breaches,
            actor,
            session,
            now,
          });
          config.lastProcessedAt = check.timestamp;
          await config.save({ session });
          await service.save({ session });
          result = {
            ...outcome,
            check: check.toObject(),
            episode: outcome.episode ? outcome.episode.toObject() : null,
            skipped: false,
          };
        });
        return result;
      } catch (err) {
        if (!isDuplicateKey(err) || attempt === MAX_DUPLICATE_RETRIES) throw err;
      } finally {
        await session.endSession();
      }
    }
    throw new Error('Monitoring evaluation exhausted duplicate-key retries');
  }

  async function evaluateEnabledServices() {
    const configs = await MonitoringConfig.find({ enabled: true }).select('service').lean();
    const results = [];
    for (const config of configs) {
      results.push(await evaluateService(config.service));
    }
    return results;
  }

  return { evaluateService, evaluateEnabledServices };
}

module.exports = {
  createMonitoringEngine,
  evaluateThresholds,
  MAX_DUPLICATE_RETRIES,
};
