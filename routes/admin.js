import express from 'express';
import db from '../database.js';
import authenticateToken from '../middlewares/authenticateToken.js';

const router = express.Router();

// Aggiorna ruolo utente
router.put('/admin/users/:id/role', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Accesso negato' });
  }
  const { role } = req.body || {};
  if (!['admin', 'player', 'user'].includes(role)) {
    return res.status(400).json({ error: 'Ruolo non valido' });
  }
  db.run('UPDATE users SET role = ? WHERE id = ?', [role, req.params.id], function (err) {
    if (err) return res.status(500).json({ error: 'Errore durante l\'aggiornamento del ruolo.' });
    if (this.changes === 0) return res.status(404).json({ error: 'Utente non trovato.' });
    res.json({ message: 'Ruolo aggiornato.', role });
  });
});

// Pulisce i dati dei tornei e match, lasciando intatti gli utenti
router.delete('/admin/clean-database', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Accesso negato' });
  }

  db.serialize(() => {
    db.run('DELETE FROM results');
    db.run('DELETE FROM brackets');
    db.run('DELETE FROM tournament_players');
    db.run('DELETE FROM tournaments');
    db.run('DELETE FROM single_matches');
    db.run('DELETE FROM single_matches_v2');
  });

  res.json({ message: 'Dati tornei e match rimossi (utenti lasciati intatti).' });
});

// Elimina un utente (solo admin)
router.delete('/admin/users/:id', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Accesso negato' });
  }
  const userId = req.params.id;
  db.run('DELETE FROM users WHERE id = ?', [userId], function (err) {
    if (err) return res.status(500).json({ error: 'Errore durante l\'eliminazione.' });
    if (this.changes === 0) return res.status(404).json({ error: 'Utente non trovato.' });
    res.json({ message: 'Utente eliminato.' });
  });
});

export default router;
