const crypto = require('node:crypto');
const { z } = require('zod');
const { pool } = require('../config/db');
const { AppError } = require('../middleware/errorMiddleware');

async function create(req, res, next) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pending = await client.query(
      `SELECT id, token, expires_at FROM invitations
       WHERE inviter_id = $1 AND status = 'pending' AND expires_at > NOW()
       ORDER BY created_at DESC LIMIT 1`,
      [req.user.id]
    );
    if (pending.rows[0]) {
      await client.query('COMMIT');
      return res.status(201).json({ invitation: pending.rows[0] });
    }

    const token = crypto.randomBytes(32).toString('base64url');
    const result = await client.query(
      `INSERT INTO invitations (inviter_id, token, status, expires_at)
       VALUES ($1,$2,'pending',NOW() + INTERVAL '72 hours')
       RETURNING id, token, status, expires_at`,
      [req.user.id, token]
    );
    await client.query('COMMIT');
    res.status(201).json({ invitation: result.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    return next(error);
  } finally {
    client.release();
  }
}

async function inspect(req, res, next) {
  try {
    const params = z.object({ token: z.string().min(20).max(64) }).parse(req.params);
    const result = await pool.query(
      `SELECT i.status, i.expires_at, u.name AS inviter_name
       FROM invitations i
       JOIN users u ON u.id = i.inviter_id
       WHERE i.token = $1`,
      [params.token]
    );
    const invitation = result.rows[0];
    if (!invitation) {
      return next(new AppError('Invitation not found', 404, 'INVITATION_NOT_FOUND'));
    }
    if (invitation.status !== 'pending' || new Date(invitation.expires_at) <= new Date()) {
      return next(new AppError('Invitation has expired', 410, 'INVITATION_EXPIRED'));
    }
    res.json({ invitation });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid invitation', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  }
}

async function acceptInvitation(client, token, inviteeId) {
  if (!token) return;
  const invitation = await client.query(
    `SELECT * FROM invitations
     WHERE token = $1 AND status = 'pending' AND expires_at > NOW()
     FOR UPDATE`,
    [token]
  );
  if (!invitation.rows[0]) {
    throw new AppError('Invitation is invalid or expired', 410, 'INVITATION_EXPIRED');
  }
  const invite = invitation.rows[0];
  if (invite.inviter_id === inviteeId) {
    throw new AppError('You cannot accept your own invitation', 400, 'INVALID_INVITATION');
  }
  if (invite.invitee_id && invite.invitee_id !== inviteeId) {
    throw new AppError('Invitation has already been accepted', 409, 'INVITATION_ACCEPTED');
  }

  const inviter = await client.query(
    'SELECT id, name, email, phone FROM users WHERE id = $1',
    [invite.inviter_id]
  );
  const invitee = await client.query(
    'SELECT id, name, email, phone FROM users WHERE id = $1',
    [inviteeId]
  );

  await client.query(
    `INSERT INTO contacts (
       owner_id, linked_user_id, name, phone, email, favorite, has_account
     )
     VALUES ($1,$2,$3,$4,$5,true,true)
     ON CONFLICT (owner_id, email) WHERE email IS NOT NULL DO UPDATE
     SET linked_user_id = EXCLUDED.linked_user_id,
         name = EXCLUDED.name,
         phone = COALESCE(EXCLUDED.phone, contacts.phone),
         has_account = true,
         deleted_at = NULL`,
    [invite.inviter_id, inviteeId, invitee.rows[0].name, invitee.rows[0].phone, invitee.rows[0].email]
  );
  await client.query(
    `INSERT INTO contacts (
       owner_id, linked_user_id, name, phone, email, favorite, has_account
     )
     VALUES ($1,$2,$3,$4,$5,true,true)
     ON CONFLICT (owner_id, email) WHERE email IS NOT NULL DO UPDATE
     SET linked_user_id = EXCLUDED.linked_user_id,
         name = EXCLUDED.name,
         phone = COALESCE(EXCLUDED.phone, contacts.phone),
         has_account = true,
         deleted_at = NULL`,
    [inviteeId, invite.inviter_id, inviter.rows[0].name, inviter.rows[0].phone, inviter.rows[0].email]
  );
  await client.query(
    `UPDATE invitations
     SET status = 'accepted', invitee_id = $2, accepted_at = NOW()
     WHERE id = $1`,
    [invite.id, inviteeId]
  );
}

module.exports = { create, inspect, acceptInvitation };
