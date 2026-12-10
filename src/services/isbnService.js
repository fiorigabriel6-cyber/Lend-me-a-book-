const axios = require('axios');
const { env } = require('../config/env');

function normalizeIsbn(value) {
  return String(value || '').replace(/[^0-9X]/gi, '').toUpperCase();
}

function validateIsbn(value) {
  const isbn = normalizeIsbn(value);
  if (!/^(?:\d{10}|\d{13})$/.test(isbn)) return false;

  if (isbn.length === 10) {
    const sum = [...isbn].reduce((total, char, index) => {
      const digit = char === 'X' ? 10 : Number(char);
      return total + digit * (10 - index);
    }, 0);
    return sum % 11 === 0;
  }

  const sum = [...isbn].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  return sum % 10 === 0;
}

async function lookupIsbn(rawIsbn) {
  const isbn = normalizeIsbn(rawIsbn);
  if (!validateIsbn(isbn)) return null;

  if (env.ISBN_PROVIDER === 'google') {
    const response = await axios.get('https://www.googleapis.com/books/v1/volumes', {
      params: { q: `isbn:${isbn}`, key: env.GOOGLE_BOOKS_API_KEY },
      timeout: 5000
    });
    const item = response.data.items?.[0]?.volumeInfo;
    if (!item) return null;
    return {
      isbn,
      title: item.title,
      author: item.authors?.join(', ') || 'Autor desconocido',
      genre: item.categories?.[0] || null,
      publishedYear: item.publishedDate ? Number(item.publishedDate.slice(0, 4)) : null,
      coverUrl: item.imageLinks?.thumbnail || null,
      provider: 'google'
    };
  }

  const response = await axios.get(`https://openlibrary.org/api/books`, {
    params: { bibkeys: `ISBN:${isbn}`, format: 'json', jscmd: 'data' },
    timeout: 5000
  });
  const item = response.data[`ISBN:${isbn}`];
  if (!item) return null;

  return {
    isbn,
    title: item.title,
    author: item.authors?.map(author => author.name).join(', ') || 'Autor desconocido',
    genre: item.subjects?.[0]?.name || null,
    publishedYear: item.publish_date ? Number(String(item.publish_date).match(/\d{4}/)?.[0]) : null,
    coverUrl: item.cover?.medium || item.cover?.large || null,
    provider: 'openlibrary'
  };
}

module.exports = { lookupIsbn, normalizeIsbn, validateIsbn };
