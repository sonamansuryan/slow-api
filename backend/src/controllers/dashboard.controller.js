const service = require('../services/dashboard.service');
const { HttpError } = require('../utils/errors');

async function dashboard(req, res) {
  res.json(await service.getDashboard());
}

async function owner(req, res) {
  if (!/^[1-9]\d{0,9}$/.test(req.params.id)) throw new HttpError(400, 'Owner id must be a positive integer');

  const details = await service.getOwner(Number(req.params.id));
  if (!details) throw new HttpError(404, 'Owner not found');
  res.json(details);
}

module.exports = { dashboard, owner };
