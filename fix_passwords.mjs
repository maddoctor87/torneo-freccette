import bcrypt from 'bcrypt';
import sqlite3 from 'sqlite3';

const db = new sqlite3.Database('/app/users.db');

const testPassword = 'password';
const hash = await bcrypt.hash(testPassword, 10);
console.log('Hash password:', hash);

db.run('UPDATE users SET password = ?', [hash], function(err) {
  if (err) {
    console.error('Errore update:', err);
  } else {
    console.log('Aggiornati', this.changes, 'utenti');
  }
  db.close();
});
