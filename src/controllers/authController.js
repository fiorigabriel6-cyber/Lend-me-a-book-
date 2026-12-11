const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const { pool } = require('../config/db');
const { env } = require('../config/env');
const { AppError } = require('../middleware/errorMiddleware');
const { acceptInvitation } = require('./invitationsController');

const credentialsSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(72),
  phone: z.string().trim().regex(/^\d{8,15}$/).optional(),
  invitationToken: z.string().min(20).max(64).optional()
});

function signToken(user) {
  return jwt.sign({ sub: user.id, email: user.email }, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN
  });
}

async function register(req, res, next) {
  const client = await pool.connect();
  try {
    const data = credentialsSchema.extend({
      name: z.string().trim().min(2).max(120)
    }).parse(req.body);
    const passwordHash = await bcrypt.hash(data.password, 12);
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO users (name, email, phone, password_hash)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, email, phone, created_at`,
      [data.name, data.email.toLowerCase(), data.phone || null, passwordHash]
    );
    const user = result.rows[0];
    await acceptInvitation(client, data.invitationToken, user.id);
    await client.query('COMMIT');
    res.status(201).json({ user, token: signToken(user) });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid registration data', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  } finally {
    client.release();
  }
}

async function login(req, res, next) {
  const client = await pool.connect();
  try {
    const data = credentialsSchema.omit({ name: true }).parse(req.body);
    await client.query('BEGIN');
    const result = await client.query(
      'SELECT id, name, email, phone, password_hash FROM users WHERE email = $1',
      [data.email.toLowerCase()]
    );
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(data.password, user.password_hash))) {
      return next(new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS'));
    }
    await acceptInvitation(client, data.invitationToken, user.id);
    await client.query('COMMIT');
    res.json({
      user: { id: user.id, name: user.name, email: user.email, phone: user.phone },
      token: signToken(user)
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid login data', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  } finally {
    client.release();
  }
}

async function profile(req, res, next) {
  try {
    const result = await pool.query(
      'SELECT id, name, email, phone, created_at FROM users WHERE id = $1',
      [req.user.id]
    );
    if (!result.rows[0]) {
      return next(new AppError('User not found', 404, 'NOT_FOUND'));
    }
    res.json({ user: result.rows[0] });
  } catch (error) {
    return next(error);
  }
}

module.exports = { register, login, profile };
