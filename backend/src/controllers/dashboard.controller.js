const service = require('../services/dashboard.service');
const { HttpError } = require('../utils/errors');

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;

// A request value that must be a positive integer; `fallback` when it is missing.
function positiveInteger(value, name, fallback) {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value)) throw new HttpError(400, `${name} must be a positive integer`);
  return Number(value);
}

async function dashboard(req, res) {
  const page = positiveInteger(req.query.page, 'page', 1);
  const pageSize = positiveInteger(req.query.pageSize, 'pageSize', DEFAULT_PAGE_SIZE);
  if (pageSize > MAX_PAGE_SIZE) throw new HttpError(400, `pageSize must be at most ${MAX_PAGE_SIZE}`);

  res.json(await service.getDashboard({ page, pageSize }));
}

async function owner(req, res) {
  const details = await service.getOwner(positiveInteger(req.params.id, 'Owner id'));
  if (!details) throw new HttpError(404, 'Owner not found');
  res.json(details);
}

module.exports = { dashboard, owner };
