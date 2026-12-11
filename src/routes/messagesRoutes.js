const express = require('express');
const router = express.Router();
const controller = require('../controllers/messagesController');
const { authMiddleware } = require('../middleware/authMiddleware');

router.use(authMiddleware);
router.get('/', controller.list);
router.post('/', controller.send);
router.patch('/:id/read', controller.markRead);
router.delete('/conversation/:otherUserId', controller.removeConversation);

module.exports = router;
