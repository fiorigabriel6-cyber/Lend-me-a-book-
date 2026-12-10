const express = require('express');
const router = express.Router();
const controller = require('../controllers/notificationsController');
const { authMiddleware } = require('../middleware/authMiddleware');

router.use(authMiddleware);
router.get('/', controller.list);
router.patch('/:id/read', controller.markRead);

module.exports = router;
