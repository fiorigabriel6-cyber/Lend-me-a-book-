const { z } = require('zod');
const { pool } = require('../config/db');
const { AppError } = require('../middleware/errorMiddleware');
const { applyPrivacyJitter } = require('../services/privacyGeoService');

const createSchema = z.object({
  bookId: z.string().uuid(),
  contactId: z.string().uuid(),
  dueDate: z.string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(value => {
      const date = new Date(`${value}T00:00:00.000Z`);
      return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
    }, 'Invalid due date')
    .transform(value => new Date(`${value}T00:00:00.000Z`)),
  captureGps: z.boolean().default(false)
}).superRefine((data, ctx) => {
  if (data.dueDate <= new Date()) {
    ctx.addIssue({ code: 'custom', path: ['dueDate'], message: 'Due date must be in the future' });
  }
});

const requestSchema = z.object({
  bookId: z.string().uuid(),
  contactId: z.string().uuid(),
  dueDate: z.string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(value => {
      const date = new Date(`${value}T00:00:00.000Z`);
      return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
    }, 'Invalid due date')
    .transform(value => new Date(`${value}T00:00:00.000Z`))
}).superRefine((data, ctx) => {
  if (data.dueDate <= new Date()) {
    ctx.addIssue({ code: 'custom', path: ['dueDate'], message: 'Due date must be in the future' });
  }
});

const acceptSchema = z.object({
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  zoneName: z.string().trim().max(120).optional()
}).superRefine((data, ctx) => {
  if ((data.latitude === undefined) !== (data.longitude === undefined)) {
    ctx.addIssue({ code: 'custom', message: 'Latitude and longitude must be provided together' });
  }
});

async function list(req, res, next) {
  try {
    const result = await pool.query(
      `SELECT l.*, b.title AS book_title, b.author AS book_author,
              c.name AS contact_name, c.phone AS contact_phone,
              lender.name AS lender_name,
              borrower.name AS borrower_name
       FROM loans l
       JOIN books b ON b.id = l.book_id
       JOIN contacts c ON c.id = l.borrower_contact_id
       JOIN users lender ON lender.id = l.lender_id
       JOIN users borrower ON borrower.id = c.linked_user_id
       WHERE l.lender_id = $1 OR c.linked_user_id = $1
       ORDER BY l.created_at DESC`,
      [req.user.id]
    );
    res.json({ loans: result.rows });
  } catch (error) {
    return next(error);
  }
}

async function create(req, res, next) {
  let client;
  try {
    client = await pool.connect();
    const data = createSchema.parse(req.body);
    await client.query('BEGIN');
    const bookResult = await client.query(
      `SELECT * FROM books WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
      [data.bookId, req.user.id]
    );
    const book = bookResult.rows[0];
    if (!book) {
      throw new AppError('Book not found', 404, 'NOT_FOUND');
    }

    if (book.status !== 'available' || book.ownership !== 'mine') {
      throw new AppError('Only available owned books can be lent', 409, 'BOOK_UNAVAILABLE');
    }

    const contactResult = await client.query(
      'SELECT * FROM contacts WHERE id = $1 AND owner_id = $2',
      [data.contactId, req.user.id]
    );
    const contact = contactResult.rows[0];
    if (!contact) {
      throw new AppError('Contact not found', 404, 'NOT_FOUND');
    }
    if (!contact.linked_user_id) {
      throw new AppError(
        'The recipient must have an account before a loan can be created',
        409,
        'RECIPIENT_ACCOUNT_REQUIRED'
      );
    }

    const loanResult = await client.query(
      `INSERT INTO loans (
         book_id, lender_id, borrower_contact_id, status, due_date, capture_gps
       )
       VALUES ($1,$2,$3,'pending',$4,$5)
       RETURNING *`,
      [book.id, req.user.id, contact.id, data.dueDate, data.captureGps]
    );
    const loan = loanResult.rows[0];
    const notificationTitle = 'Nueva solicitud de préstamo';
    const notificationMessage = `Confirmá la recepción de "${book.title}" hasta el ${data.dueDate.toISOString().slice(0, 10)}.`;

    if (contact.linked_user_id) {
      await client.query(
        `INSERT INTO notifications (user_id, loan_id, type, title, message)
         VALUES ($1,$2,'loan_request',$3,$4)`,
        [contact.linked_user_id, loan.id, notificationTitle, notificationMessage]
      );
    }
    await client.query(
      `INSERT INTO notifications (user_id, loan_id, type, title, message)
       VALUES ($1,$2,'loan_pending',$3,$4)`,
      [req.user.id, loan.id, 'Préstamo enviado y pendiente de aceptación', notificationMessage]
    );
    await client.query('COMMIT');
    res.status(201).json({ loan });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid loan data', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  } finally {
    client?.release();
  }
}

async function requestBook(req, res, next) {
  let client;
  try {
    client = await pool.connect();
    const data = requestSchema.parse(req.body);
    await client.query('BEGIN');
    const ownerContact = await client.query(
      `SELECT c.*, u.name AS owner_name
       FROM contacts c
       JOIN users u ON u.id = c.linked_user_id
       WHERE c.id = $1 AND c.owner_id = $2 AND c.linked_user_id IS NOT NULL`,
      [data.contactId, req.user.id]
    );
    const contact = ownerContact.rows[0];
    if (!contact) {
      throw new AppError('Linked contact not found', 404, 'NOT_FOUND');
    }

    const bookResult = await client.query(
      `SELECT * FROM books
       WHERE id = $1 AND owner_id = $2 AND status = 'available'
         AND ownership = 'mine' AND deleted_at IS NULL
       FOR UPDATE`,
      [data.bookId, contact.linked_user_id]
    );
    const book = bookResult.rows[0];
    if (!book) {
      throw new AppError('Book is not available', 409, 'BOOK_UNAVAILABLE');
    }

    const borrowerContact = await client.query(
      `SELECT id FROM contacts
       WHERE owner_id = $1 AND linked_user_id = $2 AND deleted_at IS NULL
       LIMIT 1`,
      [contact.linked_user_id, req.user.id]
    );
    if (!borrowerContact.rows[0]) {
      throw new AppError('You are not linked in the owner contact list', 409, 'CONTACT_NOT_LINKED');
    }
    const requesterResult = await client.query(
      'SELECT name FROM users WHERE id = $1',
      [req.user.id]
    );

    const loanResult = await client.query(
      `INSERT INTO loans (
         book_id, lender_id, borrower_contact_id, requested_by_user_id,
         status, due_date, capture_gps
       )
       VALUES ($1,$2,$3,$4,'pending',$5,false)
       RETURNING *`,
      [book.id, contact.linked_user_id, borrowerContact.rows[0].id, req.user.id, data.dueDate]
    );
    const loan = loanResult.rows[0];
    await client.query(
      `INSERT INTO notifications (user_id, loan_id, type, title, message)
       VALUES ($1,$2,'loan_request','Solicitud de préstamo',$3)`,
      [contact.linked_user_id, loan.id, `${requesterResult.rows[0].name} quiere leer "${book.title}" hasta el ${data.dueDate.toISOString().slice(0, 10)}.`]
    );
    await client.query(
      `INSERT INTO notifications (user_id, loan_id, type, title, message)
       VALUES ($1,$2,'loan_pending','Solicitud enviada',$3)`,
      [req.user.id, loan.id, `Solicitaste "${book.title}" a ${contact.owner_name}.`]
    );
    await client.query('COMMIT');
    res.status(201).json({ loan });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid loan request', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  } finally {
    client?.release();
  }
}

async function accept(req, res, next) {
  let client;
  try {
    client = await pool.connect();
    const params = z.object({ id: z.string().uuid() }).parse(req.params);
    const data = acceptSchema.parse(req.body);
    await client.query('BEGIN');
    const loanResult = await client.query(
      `SELECT l.*, b.title AS book_title, c.linked_user_id,
              b.owner_id
       FROM loans l
       JOIN books b ON b.id = l.book_id
       JOIN contacts c ON c.id = l.borrower_contact_id
       WHERE l.id = $1 AND l.status = 'pending'
       FOR UPDATE`,
      [params.id]
    );
    const loan = loanResult.rows[0];
    if (!loan) {
      throw new AppError('Pending loan not found', 404, 'NOT_FOUND');
    }
    const isRequestedLoan = Boolean(loan.requested_by_user_id);
    const canApproveRequest = isRequestedLoan && loan.owner_id === req.user.id;
    const canAcceptNormalLoan = !isRequestedLoan && loan.linked_user_id === req.user.id;
    if (!canApproveRequest && !canAcceptNormalLoan) {
      throw new AppError('Only the linked recipient can accept this loan', 403, 'FORBIDDEN');
    }
    const hasCoordinates =
      data.latitude !== undefined && data.longitude !== undefined;

    let privacy = null;
    if (!isRequestedLoan && loan.capture_gps && hasCoordinates) {
      privacy = applyPrivacyJitter(data.latitude, data.longitude);
    }
    await client.query(
      `UPDATE loans
       SET status = 'active', accepted_at = NOW(),
           latitude = $2, longitude = $3, privacy_radius_meters = $4,
           zone_name = $5, updated_at = NOW()
       WHERE id = $1`,
      [loan.id, privacy?.latitude || null, privacy?.longitude || null, privacy?.radiusMeters || null, data.zoneName || null]
    );
    await client.query(
      `UPDATE books SET status = 'lent', current_contact_id = $2, due_date = $3, updated_at = NOW()
       WHERE id = $1`,
      [loan.book_id, loan.borrower_contact_id, loan.due_date]
    );
    await client.query(
      `INSERT INTO history (user_id, book_id, loan_id, type, book_title, contact_name, note)
       SELECT l.lender_id, l.book_id, l.id, 'lent', b.title, c.name, 'Préstamo aceptado por el receptor'
       FROM loans l
       JOIN books b ON b.id = l.book_id
       JOIN contacts c ON c.id = l.borrower_contact_id
       WHERE l.id = $1`,
      [loan.id]
    );
    await client.query(
      `INSERT INTO notifications (user_id, loan_id, type, title, message)
       VALUES ($1,$2,'loan_accepted','Préstamo aceptado',$3)`,
      [loan.lender_id, loan.id, `"${loan.book_title}" fue aceptado.`]
    );
    if (isRequestedLoan) {
      await client.query(
        `INSERT INTO notifications (user_id, loan_id, type, title, message)
         VALUES ($1,$2,'loan_accepted','Solicitud aceptada',$3)`,
        [loan.requested_by_user_id, loan.id, `Tu solicitud de "${loan.book_title}" fue aceptada.`]
      );
    }
    await client.query('COMMIT');
    res.json({ loan: { id: loan.id, status: 'active', privacy } });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid coordinates', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  } finally {
    client?.release();
  }
}

async function cancel(req, res, next) {
  let client;
  try {
    client = await pool.connect();
    const params = z.object({ id: z.string().uuid() }).parse(req.params);
    await client.query('BEGIN');
    const loanResult = await client.query(
      `SELECT l.*, b.owner_id, b.title AS book_title,
              c.name AS contact_name, c.linked_user_id
       FROM loans l
       JOIN books b ON b.id = l.book_id
       JOIN contacts c ON c.id = l.borrower_contact_id
       WHERE l.id = $1 AND l.status = 'pending'
       FOR UPDATE`,
      [params.id]
    );
    const loan = loanResult.rows[0];
    if (!loan) {
      throw new AppError('Pending loan not found', 404, 'NOT_FOUND');
    }
    const isOwner = loan.owner_id === req.user.id;
    const isRequester = loan.requested_by_user_id === req.user.id;
    const isRecipient = loan.linked_user_id === req.user.id;
    if (!isOwner && !isRequester && !isRecipient) {
      throw new AppError('You cannot cancel this pending loan', 403, 'FORBIDDEN');
    }
    const isRequestedLoan = Boolean(loan.requested_by_user_id);
    await client.query(
      `UPDATE loans SET status = 'cancelled', updated_at = NOW() WHERE id = $1`,
      [loan.id]
    );
    if (isRequestedLoan && isOwner) {
      await client.query(
        `INSERT INTO notifications (user_id, loan_id, type, title, message)
         VALUES ($1,$2,'rejected','Solicitud rechazada',$3)`,
        [loan.requested_by_user_id, loan.id, `Tu solicitud de "${loan.book_title}" fue rechazada.`]
      );
    } else if (isRequestedLoan && isRequester) {
      await client.query(
        `INSERT INTO notifications (user_id, loan_id, type, title, message)
         VALUES ($1,$2,'cancelled','Solicitud cancelada',$3)`,
        [loan.owner_id, loan.id, `${loan.contact_name} canceló la solicitud de "${loan.book_title}".`]
      );
    } else if (isRecipient) {
      await client.query(
        `INSERT INTO notifications (user_id, loan_id, type, title, message)
         VALUES ($1,$2,'rejected','Préstamo rechazado',$3)`,
        [loan.owner_id, loan.id, `${loan.contact_name} rechazó el préstamo de "${loan.book_title}".`]
      );
    } else if (isOwner) {
      await client.query(
        `INSERT INTO notifications (user_id, loan_id, type, title, message)
         VALUES ($1,$2,'cancelled','Préstamo cancelado',$3)`,
        [loan.linked_user_id, loan.id, `El préstamo de "${loan.book_title}" fue cancelado.`]
      );
    }
    await client.query('COMMIT');
    res.json({ loan: { id: loan.id, status: 'cancelled' } });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid loan id', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  } finally {
    client?.release();
  }
}

async function returnBook(req, res, next) {
  let client;
  try {
    client = await pool.connect();
    const params = z.object({ id: z.string().uuid() }).parse(req.params);
    await client.query('BEGIN');
    const loanResult = await client.query(
      `SELECT l.*, b.title AS book_title, b.owner_id, b.ownership,
              c.name AS contact_name, c.linked_user_id
       FROM loans l
       JOIN books b ON b.id = l.book_id
       JOIN contacts c ON c.id = l.borrower_contact_id
       WHERE l.id = $1 AND l.status = 'active'
       FOR UPDATE`,
      [params.id]
    );
    const loan = loanResult.rows[0];
    if (!loan) {
      throw new AppError('Active loan not found', 404, 'NOT_FOUND');
    }
    if (loan.owner_id !== req.user.id && loan.linked_user_id !== req.user.id) {
      throw new AppError('You cannot return this loan', 403, 'FORBIDDEN');
    }

    await client.query(
      `UPDATE loans SET status = 'returned', returned_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [loan.id]
    );
    await client.query(
      `UPDATE books SET status = 'available', current_contact_id = NULL, due_date = NULL,
       deleted_at = CASE WHEN ownership = 'borrowed' THEN NOW() ELSE deleted_at END,
       updated_at = NOW() WHERE id = $1`,
      [loan.book_id]
    );
    await client.query(
      `INSERT INTO history (user_id, book_id, loan_id, type, book_title, contact_name, note)
       VALUES ($1,$2,$3,'returned',$4,$5,'Book returned')`,
      [loan.owner_id, loan.book_id, loan.id, loan.book_title, loan.contact_name]
    );
    await client.query(
      `INSERT INTO history (user_id, book_id, loan_id, type, book_title, contact_name, note)
       SELECT c.linked_user_id, $2, $3, 'returned', $4, $5, 'Book returned'
       FROM contacts c
       WHERE c.id = $1 AND c.linked_user_id IS NOT NULL`,
      [loan.borrower_contact_id, loan.book_id, loan.id, loan.book_title, loan.contact_name]
    );
    await client.query('COMMIT');
    res.json({ loan: { id: loan.id, status: 'returned' } });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (error instanceof z.ZodError) {
      return next(new AppError('Invalid loan id', 400, 'VALIDATION_ERROR', error.flatten()));
    }
    return next(error);
  } finally {
    client?.release();
  }
}

async function map(req, res, next) {
  try {
    const result = await pool.query(
      `SELECT l.id, l.book_id, b.title, b.author, l.latitude, l.longitude,
              l.privacy_radius_meters, l.zone_name, l.due_date,
              c.name AS contact_name
       FROM loans l
       JOIN books b ON b.id = l.book_id
       JOIN contacts c ON c.id = l.borrower_contact_id
       WHERE l.status = 'active'
         AND l.latitude IS NOT NULL AND l.longitude IS NOT NULL
         AND l.lender_id = $1
       ORDER BY l.created_at DESC`,
      [req.user.id]
    );
    res.json({ locations: result.rows });
  } catch (error) {
    return next(error);
  }
}

module.exports = { list, create, requestBook, accept, cancel, returnBook, map };
