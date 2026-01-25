const bcrypt = require('bcrypt');
const sqlite3 = require('sqlite3');

const db = new sqlite3.Database('/home/madpi/dats-tournament/torneo-freccette/users.db');

const testPassword = 'password';
bcrypt.hash(testPassword, 10, (err, hash) => {
  if (err) {
    console.error('Errore hash:', err);
    process.exit(1);
  }
  console.log('Hash password:', hash);
  
  db.run('UPDATE users SET password = ?', [hash], function(err) {
    if (err) {
      console.error('Errore update:', err);
    } else {
      console.log('Aggiornati', this.changes, 'utenti');
    }
    db.close();
  });
});
