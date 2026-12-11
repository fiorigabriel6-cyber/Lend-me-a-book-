const cron = require('node-cron');
const { pool } = require('../config/db');
const { env } = require('../config/env');

async function generateReminders() {
  const result = await pool.query(
    `WITH due_loans AS (
       SELECT l.id, l.lender_id, l.due_date, b.title,
              c.name AS contact_name, c.linked_user_id
       FROM loans l
       JOIN books b ON b.id = l.book_id
       JOIN contacts c ON c.id = l.borrower_contact_id
       WHERE l.status = 'active'
         AND l.due_date <= CURRENT_DATE + INTERVAL '2 days'
     ),
     inserted AS (
       INSERT INTO notifications (user_id, loan_id, type, title, message)
       SELECT lender_id, id, 'loan_due',
              CASE WHEN due_date < CURRENT_DATE THEN 'Préstamo vencido' ELSE 'Préstamo por vencer' END,
              CASE WHEN due_date < CURRENT_DATE
                THEN 'El préstamo de "' || title || '" está vencido.'
                ELSE 'El préstamo de "' || title || '" vence el ' || due_date || '.'
              END
       FROM due_loans
       WHERE NOT EXISTS (
         SELECT 1 FROM notifications n
         WHERE n.loan_id = due_loans.id
           AND n.type = 'loan_due'
           AND n.created_at::date = CURRENT_DATE
       )
       RETURNING id
     )
     SELECT COUNT(*)::int AS created FROM inserted`
  );
  return result.rows[0].created;
}

function startRemindersJob() {
  if (!cron.validate(env.REMINDER_CRON)) {
    throw new Error(`Invalid REMINDER_CRON expression: ${env.REMINDER_CRON}`);
  }
  return cron.schedule(env.REMINDER_CRON, async () => {
    try {
      await generateReminders();
    } catch (error) {
      console.error('Reminder job failed', error);
    }
  });
}

module.exports = { generateReminders, startRemindersJob };
