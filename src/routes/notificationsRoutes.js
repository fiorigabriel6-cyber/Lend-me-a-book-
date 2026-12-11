const express = require('express');
const router = express.Router();
const controller = require('../controllers/notificationsController');
const { authMiddleware } = require('../middleware/authMiddleware');

router.use(authMiddleware);
router.get('/', controller.list);
router.patch('/:id/read', controller.markRead);
router.delete('/', controller.removeAll);
router.delete('/:id', controller.remove);

module.exports = router;
