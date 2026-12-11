const { z } = require('zod');
const { pool } = require('../config/db');
const { AppError } = require('../middleware/errorMiddleware');

async function list(req, res, next) {
  try {
    const result = await pool.query(
      `SELECT m.*,
              sender.name AS sender_name,
              receiver.name AS receiver_name
       FROM messages m
       JOIN users sender ON sender.id = m.sender_id
       JOIN users receiver ON receiver.id = m.receiver_id
       WHERE (m.sender_id = $1 OR m.receiver_id = $1)
         AND (
           (m.sender_id = $1 AND m.deleted_by_sender_at IS NULL)
           OR
           (m.receiver_id = $1 AND m.deleted_by_receiver_at IS NULL)
         )
       ORDER BY m.created_at DESC
       LIMIT 250`,
      [req.user.id]
    );
    res.json({ messages: result.rows });
  } catch (error) {
    return next(error);
  }
}

async function send(req, res, next) {
  try {
    const data = z.object({
      contactId: z.string().uuid(),
      body: z.string().trim().min(1).max(1000)
    }).parse(req.body);
    const contact = await pool.query(
      `SELECT id, linked_user_id FROM contacts
       WHERE id = $1 AND owner_id = $2 AND linked_user_id IS NOT NULL`,
      [data.contactId, req.user.id]
    );
    if (!contact.rows[0]) {
      return next(new AppError('Linked contact not found', 404, 'NOT_FOUND'));
    }

    const result = await pool.query(
      `INSERT INTO messages (sender_id, receiver_id, contact_id, body)
       VALUES ($1,$2,$3,$4)
       RETURNING *`,
      [req.user.id, contact.rows[0].linked_user_id, data.contactId, data.body]
    );
    res.status(201).json({ message: result.rows[0] });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid message', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  }
}

async function markRead(req, res, next) {
  try {
    const params = z.object({ id: z.string().uuid() }).parse(req.params);
    const result = await pool.query(
      `UPDATE messages SET read_at = COALESCE(read_at, NOW())
       WHERE id = $1 AND receiver_id = $2
       RETURNING *`,
      [params.id, req.user.id]
    );
    if (!result.rows[0]) {
      return next(new AppError('Message not found', 404, 'NOT_FOUND'));
    }
    res.json({ message: result.rows[0] });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid message id', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  }
}

async function removeConversation(req, res, next) {
  try {
    const params = z.object({ otherUserId: z.string().uuid() }).parse(req.params);
    const result = await pool.query(
      `UPDATE messages
       SET deleted_by_sender_at = CASE
             WHEN sender_id = $1 THEN COALESCE(deleted_by_sender_at, NOW())
             ELSE deleted_by_sender_at
           END,
           deleted_by_receiver_at = CASE
             WHEN receiver_id = $1 THEN COALESCE(deleted_by_receiver_at, NOW())
             ELSE deleted_by_receiver_at
           END
       WHERE (sender_id = $1 AND receiver_id = $2)
          OR (sender_id = $2 AND receiver_id = $1)
       RETURNING id`,
      [req.user.id, params.otherUserId]
    );
    if (!result.rows.length) {
      return next(new AppError('Conversation not found', 404, 'NOT_FOUND'));
    }
    res.status(204).send();
  } catch (error) {
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid conversation', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  }
}

module.exports = { list, send, markRead, removeConversation };
