const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { env } = require('./config/env');
const { errorMiddleware } = require('./middleware/errorMiddleware');
const authRoutes = require('./routes/authRoutes');
const booksRoutes = require('./routes/booksRoutes');
const contactsRoutes = require('./routes/contactsRoutes');
const loansRoutes = require('./routes/loansRoutes');
const notificationsRoutes = require('./routes/notificationsRoutes');
const messagesRoutes = require('./routes/messagesRoutes');
const invitationsRoutes = require('./routes/invitationsRoutes');
const syncRoutes = require('./routes/syncRoutes');

const app = express();

app.disable('x-powered-by');
app.use(helmet());
app.use(cors({ origin: env.CORS_ORIGIN === '*' ? '*' : env.CORS_ORIGIN.split(',') }));
app.use(express.json({ limit: '100kb' }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.use('/api/auth', authRoutes);
app.use('/api/books', booksRoutes);
app.use('/api/contacts', contactsRoutes);
app.use('/api/loans', loansRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/messages', messagesRoutes);
app.use('/api/invitations', invitationsRoutes);
app.use('/api/sync', syncRoutes);

app.use((_req, res) => {
  res.status(404).json({
    error: { code: 'NOT_FOUND', message: 'Route not found' }
  });
});

app.use(errorMiddleware);

module.exports = app;
