const { z } = require('zod');
const { pool } = require('../config/db');
const { AppError } = require('../middleware/errorMiddleware');
const { lookupIsbn, validateIsbn } = require('../services/isbnService');

const createSchema = z.object({
  title: z.string().trim().min(1).max(255),
  author: z.string().trim().min(1).max(255),
  genre: z.string().trim().max(80).optional().nullable(),
  isbn: z.string().trim().optional().nullable(),
  coverUrl: z.string().url().optional().nullable(),
  coverColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  ownership: z.enum(['mine', 'borrowed']),
  contactId: z.string().uuid().optional().nullable(),
  dueDate: z.coerce.date().optional().nullable()
}).superRefine((data, ctx) => {
  if (data.isbn && !validateIsbn(data.isbn)) {
    ctx.addIssue({ code: 'custom', path: ['isbn'], message: 'Invalid ISBN' });
  }
  if (data.ownership === 'borrowed' && (!data.contactId || !data.dueDate)) {
    ctx.addIssue({ code: 'custom', path: ['contactId'], message: 'Borrowed books require contact and due date' });
  }
});

async function list(req, res, next) {
  try {
    const result = await pool.query(
      `SELECT b.*,
              c.name AS contact_name,
              c.phone AS contact_phone,
              lender.name AS lender_name,
              rating_summary.average_rating,
              rating_summary.rating_count,
              own_rating.rating AS user_rating,
              CASE WHEN b.owner_id <> $1 THEN 'borrowed' ELSE b.status END AS status,
              CASE WHEN b.owner_id <> $1 THEN active_loan.due_date ELSE b.due_date END AS due_date,
              CASE WHEN b.owner_id <> $1 THEN 'borrowed' ELSE b.ownership END AS ownership
       FROM books b
       JOIN users lender ON lender.id = b.owner_id
       LEFT JOIN contacts c ON c.id = b.current_contact_id
       LEFT JOIN LATERAL (
         SELECT l.due_date
         FROM loans l
         JOIN contacts recipient ON recipient.id = l.borrower_contact_id
         WHERE l.book_id = b.id
           AND l.status = 'active'
           AND recipient.linked_user_id = $1
         LIMIT 1
       ) active_loan ON TRUE
       LEFT JOIN LATERAL (
         SELECT ROUND(AVG(br.rating)::numeric, 1) AS average_rating,
                COUNT(*)::int AS rating_count
         FROM book_ratings br
         WHERE br.book_id = b.id
       ) rating_summary ON TRUE
       LEFT JOIN book_ratings own_rating ON own_rating.book_id = b.id AND own_rating.user_id = $1
       WHERE (b.owner_id = $1 OR active_loan.due_date IS NOT NULL)
         AND b.deleted_at IS NULL
       ORDER BY b.created_at DESC`,
      [req.user.id]
    );
    res.json({ books: result.rows });
  } catch (error) {
    return next(error);
  }
}

async function lookup(req, res, next) {
  try {
    const data = z.object({ isbn: z.string() }).parse(req.params);
    const book = await lookupIsbn(data.isbn);
    if (!book) {
      return next(new AppError('ISBN not found or invalid', 404, 'ISBN_NOT_FOUND'));
    }
    res.json({ book });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid ISBN', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    if (error.isAxiosError) {
      return next(new AppError('The ISBN provider is unavailable', 503, 'ISBN_PROVIDER_UNAVAILABLE'));
    }
    return next(error);
  }
}

async function create(req, res, next) {
  let client;
  try {
    client = await pool.connect();
    const data = createSchema.parse(req.body);
    let contact;
    if (data.ownership === 'borrowed') {
      const contactResult = await client.query(
        'SELECT id, name FROM contacts WHERE id = $1 AND owner_id = $2',
        [data.contactId, req.user.id]
      );
      if (!contactResult.rows[0]) {
        throw new AppError('Contact not found', 404, 'NOT_FOUND');
      }
      contact = contactResult.rows[0];
    }

    await client.query('BEGIN');
    const status = data.ownership === 'borrowed' ? 'borrowed' : 'available';
    const result = await client.query(
      `INSERT INTO books (
         owner_id, title, author, genre, isbn, cover_url, cover_color,
         ownership, status, current_contact_id, due_date
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING *`,
      [
        req.user.id,
        data.title,
        data.author,
        data.genre || null,
        data.isbn || null,
        data.coverUrl || null,
        data.coverColor || '#C85A32',
        data.ownership,
        status,
        data.ownership === 'borrowed' ? data.contactId : null,
        data.ownership === 'borrowed' ? data.dueDate : null
      ]
    );
    const book = result.rows[0];
    await client.query(
      `INSERT INTO history (user_id, book_id, type, book_title, contact_name, note)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        req.user.id,
        book.id,
        data.ownership === 'borrowed' ? 'borrowed' : 'added',
        book.title,
        data.ownership === 'borrowed' ? contact.name : null,
        data.ownership === 'borrowed' ? 'Added as borrowed from a contact' : 'Added to personal library'
      ]
    );
    await client.query('COMMIT');
    res.status(201).json({ book });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid book data', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  } finally {
    client?.release();
  }
}

async function history(req, res, next) {
  try {
    const result = await pool.query(
      `SELECT * FROM history WHERE user_id = $1 ORDER BY occurred_at DESC`,
      [req.user.id]
    );
    res.json({ history: result.rows });
  } catch (error) {
    return next(error);
  }
}

async function remove(req, res, next) {
  let client;
  try {
    client = await pool.connect();
    const params = z.object({ id: z.string().uuid() }).parse(req.params);
    await client.query('BEGIN');
    const book = await client.query(
      'SELECT id FROM books WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL',
      [params.id, req.user.id]
    );
    if (!book.rows[0]) {
      throw new AppError('Book not found', 404, 'NOT_FOUND');
    }

    const activeLoan = await client.query(
      `SELECT 1 FROM loans
       WHERE book_id = $1 AND status IN ('pending', 'active')
       LIMIT 1`,
      [params.id]
    );
    if (activeLoan.rows[0]) {
      throw new AppError(
        'The book has a pending or active loan',
        409,
        'BOOK_HAS_ACTIVE_LOAN'
      );
    }

    await client.query(
      `UPDATE books SET deleted_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND owner_id = $2`,
      [params.id, req.user.id]
    );
    await client.query('COMMIT');
    res.status(204).send();
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid book id', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  } finally {
    client?.release();
  }
}

async function rate(req, res, next) {
  try {
    const params = z.object({
      id: z.string().uuid(),
      rating: z.number().int().min(1).max(5)
    }).parse({ id: req.params.id, rating: req.body.rating });
    const visibleBook = await pool.query(
      `SELECT b.id
       FROM books b
       LEFT JOIN LATERAL (
         SELECT 1 AS exists FROM loans l
         JOIN contacts c ON c.id = l.borrower_contact_id
         WHERE l.book_id = b.id
           AND l.status = 'active'
           AND c.linked_user_id = $1
         LIMIT 1
       ) borrowed ON TRUE
       WHERE b.id = $2 AND b.deleted_at IS NULL
         AND (b.owner_id = $1 OR borrowed.exists IS NOT NULL)`,
      [req.user.id, params.id]
    );
    if (!visibleBook.rows[0]) {
      return next(new AppError('Book not found', 404, 'NOT_FOUND'));
    }

    const result = await pool.query(
      `INSERT INTO book_ratings (user_id, book_id, rating)
       VALUES ($1,$2,$3)
       ON CONFLICT (user_id, book_id)
       DO UPDATE SET rating = EXCLUDED.rating, updated_at = NOW()
       RETURNING rating`,
      [req.user.id, params.id, params.rating]
    );
    res.json({ rating: result.rows[0].rating });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid rating', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  }
}

module.exports = { list, lookupIsbn: lookup, create, history, remove, rate };
