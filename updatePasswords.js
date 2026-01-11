import bcrypt from 'bcrypt';

const password = process.env.PASSWORD_TO_HASH || 'change-me';
const saltRounds = 10;
bcrypt.hash(password, saltRounds, (err, hash) => {
  if (err) {
    console.error('Errore durante l\'hashing della password:', err.message);
  } else {
    console.log('Password hashata:', hash);
  }
});
