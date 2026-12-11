const express = require('express');
const router = express.Router();
const controller = require('../controllers/invitationsController');
const { authMiddleware } = require('../middleware/authMiddleware');

router.get('/:token', controller.inspect);
router.post('/', authMiddleware, controller.create);

module.exports = router;
