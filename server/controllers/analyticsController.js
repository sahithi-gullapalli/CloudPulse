const Alert = require('../models/Alert');
const Incident = require('../models/Incident');
const MonitoringCheck = require('../models/MonitoringCheck');
const Service = require('../models/Service');
const { success } = require('../utils/apiResponse');

async function getAnalytics(req, res, next) {
  try {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [
      incidentsByStatus,
      incidentsBySeverity,
      servicesByHealth,
      alertsByStatus,
      monitoringTrend,
    ] = await Promise.all([
      Incident.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Incident.aggregate([{ $group: { _id: '$severity', count: { $sum: 1 } } }]),
      Service.aggregate([
        { $match: { isActive: true } },
        { $group: { _id: '$healthStatus', count: { $sum: 1 } } },
      ]),
      Alert.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      MonitoringCheck.aggregate([
        { $match: { timestamp: { $gte: since } } },
        {
          $group: {
            _id: {
              $dateTrunc: { date: '$timestamp', unit: 'hour', timezone: 'UTC' },
            },
            checks: { $sum: 1 },
            cpuPercent: { $avg: '$metrics.cpuPercent' },
            memoryPercent: { $avg: '$metrics.memoryPercent' },
            latencyMs: { $avg: '$metrics.latencyMs' },
          },
        },
        { $sort: { _id: 1 } },
      ]),
    ]);

    return success(res, 200, 'Analytics', {
      generatedAt: new Date(),
      monitoringWindowStart: since,
      incidents: {
        byStatus: incidentsByStatus,
        bySeverity: incidentsBySeverity,
      },
      services: { byHealth: servicesByHealth },
      alerts: { byStatus: alertsByStatus },
      monitoringTrend: monitoringTrend.map((point) => ({
        timestamp: point._id,
        checks: point.checks,
        cpuPercent: point.cpuPercent,
        memoryPercent: point.memoryPercent,
        latencyMs: point.latencyMs,
      })),
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getAnalytics };
