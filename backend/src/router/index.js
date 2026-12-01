const { Router } = require('express');
const dashboard = require('../controllers/dashboard.controller');

const router = Router();

router.get('/dashboard', dashboard.dashboard);
router.get('/owners/:id', dashboard.owner);

module.exports = router;
