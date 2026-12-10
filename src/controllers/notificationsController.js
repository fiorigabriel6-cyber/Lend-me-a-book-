const { z } = require('zod');
const { pool } = require('../config/db');
const { AppError } = require('../middleware/errorMiddleware');

async function list(req, res, next) {
  try {
    const result = await pool.query(
      `SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [req.user.id]
    );
    res.json({ notifications: result.rows });
  } catch (error) {
    return next(error);
  }
}

async function markRead(req, res, next) {
  try {
    const params = z.object({ id: z.string().uuid() }).parse(req.params);
    const result = await pool.query(
      `UPDATE notifications SET read_at = COALESCE(read_at, NOW())
       WHERE id = $1 AND user_id = $2
       RETURNING *`,
      [params.id, req.user.id]
    );
    if (!result.rows[0]) {
      return next(new AppError('Notification not found', 404, 'NOT_FOUND'));
    }
    res.json({ notification: result.rows[0] });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid notification id', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  }
}

module.exports = { list, markRead };
