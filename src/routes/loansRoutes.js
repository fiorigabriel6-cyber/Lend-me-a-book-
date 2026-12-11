const express = require('express');
const router = express.Router();
const controller = require('../controllers/loansController');
const { authMiddleware } = require('../middleware/authMiddleware');

router.use(authMiddleware);
router.get('/', controller.list);
router.post('/', controller.create);
router.post('/request', controller.requestBook);
router.post('/:id/accept', controller.accept);
router.post('/:id/cancel', controller.cancel);
router.post('/:id/return', controller.returnBook);
router.get('/map', controller.map);

module.exports = router;
