const { z } = require('zod');
const { pool } = require('../config/db');
const { AppError } = require('../middleware/errorMiddleware');

const contactSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().regex(/^\d{8,15}$/).optional(),
  email: z.string().trim().email().max(255).optional(),
  favorite: z.boolean().default(false),
  hasAccount: z.boolean().default(false),
  linkedUserId: z.string().uuid().optional().nullable(),
  avatarColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default('#C85A32')
}).superRefine((data, ctx) => {
  if (!data.phone && !data.email) {
    ctx.addIssue({ code: 'custom', message: 'Phone or email is required' });
  }
});

async function list(req, res, next) {
  try {
    const result = await pool.query(
      `SELECT c.*, COUNT(b.id) FILTER (WHERE b.status <> 'available') AS active_loans
       FROM contacts c
       LEFT JOIN books b ON b.current_contact_id = c.id
       WHERE c.owner_id = $1
         AND c.deleted_at IS NULL
       GROUP BY c.id
       ORDER BY c.favorite DESC, c.name ASC`,
      [req.user.id]
    );
    res.json({ contacts: result.rows });
  } catch (error) {
    return next(error);
  }
}

async function create(req, res, next) {
  try {
    const data = contactSchema.parse(req.body);
    if (data.linkedUserId && data.linkedUserId === req.user.id) {
      throw new AppError('A contact cannot be linked to its owner', 400, 'VALIDATION_ERROR');
    }
    if (data.linkedUserId && !data.hasAccount) {
      throw new AppError('A linked contact must have an account', 400, 'VALIDATION_ERROR');
    }
    const normalizedPhone = data.phone || null;
    const normalizedEmail = data.email?.toLowerCase() || null;
    const matchedUser = await pool.query(
      `SELECT id FROM users
       WHERE id <> $1 AND (
         ($2::varchar IS NOT NULL AND phone = $2)
         OR ($3::varchar IS NOT NULL AND email = $3)
       )
       LIMIT 1`,
      [req.user.id, normalizedPhone, normalizedEmail]
    );
    const linkedUserId = data.linkedUserId || matchedUser.rows[0]?.id || null;

    if (linkedUserId && linkedUserId === req.user.id) {
      throw new AppError('A contact cannot be linked to its owner', 400, 'VALIDATION_ERROR');
    }
    if (linkedUserId) {
      const linkedUser = await pool.query('SELECT id FROM users WHERE id = $1', [linkedUserId]);
      if (!linkedUser.rows[0]) {
        throw new AppError('Linked user not found', 404, 'NOT_FOUND');
      }
    }

    const deletedContact = await pool.query(
      `SELECT id FROM contacts
       WHERE owner_id = $1 AND deleted_at IS NOT NULL
         AND (($2::varchar IS NOT NULL AND phone = $2)
           OR ($3::varchar IS NOT NULL AND email = $3))
       LIMIT 1`,
      [req.user.id, normalizedPhone, normalizedEmail]
    );
    if (deletedContact.rows[0]) {
      const result = await pool.query(
        `UPDATE contacts
         SET name = $2, phone = $3, email = $4, favorite = $5,
             has_account = $6, linked_user_id = $7, avatar_color = $8,
             deleted_at = NULL
         WHERE id = $1 AND owner_id = $9
         RETURNING *`,
        [
          deletedContact.rows[0].id,
          data.name,
          normalizedPhone,
          normalizedEmail,
          data.favorite,
          Boolean(linkedUserId) || data.hasAccount,
          linkedUserId,
          data.avatarColor,
          req.user.id
        ]
      );
      return res.status(201).json({ contact: result.rows[0] });
    }

    const result = await pool.query(
      `INSERT INTO contacts (
         owner_id, name, phone, email, favorite, has_account, linked_user_id, avatar_color
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING *`,
      [
        req.user.id,
        data.name,
        normalizedPhone,
        normalizedEmail,
        data.favorite,
        Boolean(linkedUserId) || data.hasAccount,
        linkedUserId,
        data.avatarColor
      ]
    );
    res.status(201).json({ contact: result.rows[0] });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid contact data', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  }
}

async function toggleFavorite(req, res, next) {
  try {
    const params = z.object({ id: z.string().uuid() }).parse(req.params);
    const result = await pool.query(
      `UPDATE contacts SET favorite = NOT favorite
       WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL
       RETURNING *`,
      [params.id, req.user.id]
    );
    if (!result.rows[0]) {
      return next(new AppError('Contact not found', 404, 'NOT_FOUND'));
    }
    res.json({ contact: result.rows[0] });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid contact id', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  }
}

async function remove(req, res, next) {
  let client;
  try {
    client = await pool.connect();
    const params = z.object({ id: z.string().uuid() }).parse(req.params);
    await client.query('BEGIN');
    const contact = await client.query(
      'SELECT id FROM contacts WHERE id = $1 AND owner_id = $2',
      [params.id, req.user.id]
    );
    if (!contact.rows[0]) {
      throw new AppError('Contact not found', 404, 'NOT_FOUND');
    }
    const activeLoans = await client.query(
      `SELECT 1 FROM loans
       WHERE borrower_contact_id = $1 AND lender_id = $2
         AND status IN ('pending', 'active')
       LIMIT 1`,
      [params.id, req.user.id]
    );
    if (activeLoans.rows[0]) {
      throw new AppError(
        'The contact has active or pending loans',
        409,
        'CONTACT_HAS_ACTIVE_LOANS'
      );
    }

    const result = await client.query(
      `UPDATE contacts SET deleted_at = NOW()
       WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL
       RETURNING id`,
      [params.id, req.user.id]
    );
    await client.query('COMMIT');
    res.status(204).send();
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid contact id', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  } finally {
    client?.release();
  }
}

async function detail(req, res, next) {
  try {
    const params = z.object({ id: z.string().uuid() }).parse(req.params);
    const contactResult = await pool.query(
      `SELECT c.*, COUNT(b.id) FILTER (WHERE b.status <> 'available') AS active_loans
       FROM contacts c
       LEFT JOIN books b ON b.current_contact_id = c.id
       WHERE c.id = $1 AND c.owner_id = $2 AND c.deleted_at IS NULL
       GROUP BY c.id`,
      [params.id, req.user.id]
    );
    const contact = contactResult.rows[0];
    if (!contact) {
      return next(new AppError('Contact not found', 404, 'NOT_FOUND'));
    }

    let books = [];
    if (contact.linked_user_id) {
      const booksResult = await pool.query(
        `SELECT b.id, b.title, b.author, b.genre, b.isbn, b.cover_color,
                b.status, b.created_at
         FROM books b
         WHERE b.owner_id = $1 AND b.status = 'available'
           AND b.ownership = 'mine' AND b.deleted_at IS NULL
         ORDER BY b.created_at DESC`,
        [contact.linked_user_id]
      );
      books = booksResult.rows;
    }
    res.json({ contact, books });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid contact id', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  }
}

module.exports = { list, create, toggleFavorite, remove, detail };
