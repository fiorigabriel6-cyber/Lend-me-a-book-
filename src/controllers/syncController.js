const { pool } = require('../config/db');

async function sync(req, res, next) {
  try {
    const [books, contacts, loans, notifications, messages, history] = await Promise.all([
      pool.query(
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
           WHERE l.book_id = b.id AND l.status = 'active'
             AND recipient.linked_user_id = $1
           LIMIT 1
         ) active_loan ON TRUE
         LEFT JOIN LATERAL (
           SELECT ROUND(AVG(br.rating)::numeric, 1) AS average_rating,
                  COUNT(*)::int AS rating_count
           FROM book_ratings br
           WHERE br.book_id = b.id
         ) rating_summary ON TRUE
         LEFT JOIN book_ratings own_rating
           ON own_rating.book_id = b.id AND own_rating.user_id = $1
         WHERE (b.owner_id = $1 OR active_loan.due_date IS NOT NULL)
           AND b.deleted_at IS NULL
         ORDER BY b.created_at DESC`,
        [req.user.id]
      ),
      pool.query(
        `SELECT c.*, COUNT(b.id) FILTER (WHERE b.status <> 'available') AS active_loans
         FROM contacts c
         LEFT JOIN books b ON b.current_contact_id = c.id
         WHERE c.owner_id = $1 AND c.deleted_at IS NULL
         GROUP BY c.id
         ORDER BY c.favorite DESC, c.name ASC`,
        [req.user.id]
      ),
      pool.query(
        `SELECT l.*, b.title AS book_title, b.author AS book_author,
                c.name AS contact_name, c.phone AS contact_phone,
                lender.name AS lender_name, borrower.name AS borrower_name
         FROM loans l
         JOIN books b ON b.id = l.book_id
         JOIN contacts c ON c.id = l.borrower_contact_id
         JOIN users lender ON lender.id = l.lender_id
         JOIN users borrower ON borrower.id = c.linked_user_id
         WHERE l.lender_id = $1 OR c.linked_user_id = $1
         ORDER BY l.created_at DESC`,
        [req.user.id]
      ),
      pool.query(
        `SELECT * FROM notifications
         WHERE user_id = $1 AND deleted_at IS NULL
         ORDER BY created_at DESC LIMIT 100`,
        [req.user.id]
      ),
      pool.query(
        `SELECT m.*, sender.name AS sender_name, receiver.name AS receiver_name
         FROM messages m
         JOIN users sender ON sender.id = m.sender_id
         JOIN users receiver ON receiver.id = m.receiver_id
         WHERE (m.sender_id = $1 OR m.receiver_id = $1)
           AND (
             (m.sender_id = $1 AND m.deleted_by_sender_at IS NULL)
             OR (m.receiver_id = $1 AND m.deleted_by_receiver_at IS NULL)
           )
         ORDER BY m.created_at DESC LIMIT 250`,
        [req.user.id]
      ),
      pool.query(
        `SELECT * FROM history
         WHERE user_id = $1
         ORDER BY occurred_at DESC`,
        [req.user.id]
      )
    ]);

    res.json({
      serverTime: new Date().toISOString(),
      books: books.rows,
      contacts: contacts.rows,
      loans: loans.rows,
      notifications: notifications.rows,
      messages: messages.rows,
      history: history.rows
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = { sync };
