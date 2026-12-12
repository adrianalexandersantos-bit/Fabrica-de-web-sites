import { rangeFromQuery, visitsOverview, factoryGrowth, organicTraffic, trafficBreakdowns, countryDetail } from '../../analytics/queries.js';
import { badRequest } from '../app.js';

export default async function (app) {
  const range = (req) => { try { return rangeFromQuery(req.query); } catch (e) { throw badRequest(e.message); } };
  const dom = (req) => (req.query.domain_id ? Number(req.query.domain_id) : null);
  app.get('/api/visits/overview', async (req) => visitsOverview(range(req), dom(req)));
  app.get('/api/visits/growth', async (req) => factoryGrowth(range(req), dom(req)));
  app.get('/api/visits/organic', async (req) => organicTraffic(range(req), dom(req)));
  app.get('/api/visits/breakdowns', async (req) => trafficBreakdowns(range(req), dom(req)));
  app.get('/api/visits/country/:code', async (req) => {
    if (!/^[A-Za-z]{2}$/.test(req.params.code)) throw badRequest('Código de país ISO-2 requerido');
    return countryDetail(req.params.code, range(req));
  });
}
