const express = require('express');
const router = express.Router();
const controller = require('../controllers/booksController');
const { authMiddleware } = require('../middleware/authMiddleware');

router.use(authMiddleware);
router.get('/', controller.list);
router.get('/isbn/:isbn', controller.lookupIsbn);
router.post('/', controller.create);
router.get('/history', controller.history);
router.delete('/:id', controller.remove);
router.put('/:id/rating', controller.rate);

module.exports = router;
