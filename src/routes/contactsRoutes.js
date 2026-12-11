const express = require('express');
const router = express.Router();
const controller = require('../controllers/contactsController');
const { authMiddleware } = require('../middleware/authMiddleware');

router.use(authMiddleware);
router.get('/', controller.list);
router.post('/', controller.create);
router.patch('/:id/favorite', controller.toggleFavorite);
router.delete('/:id', controller.remove);
router.get('/:id', controller.detail);

module.exports = router;
