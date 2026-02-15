import {
  DEFAULT_GAME_TYPE,
  DEFAULT_START_RULE,
  getStartScore,
  resolveFinishRule,
  resolveInRule,
  resolveStartRule
} from '../../lib/gameRules.js';

/**
 * MatchService - Gestisce partite, punteggi e rating
 * Estratto dal monolite video-signaling.js
 */
export class MatchService {
  constructor(databaseService) {
    this.databaseService = databaseService;
    
    // Cache per rating calculations
    this.ratingCache = new Map();
    this.RATING_CACHE_TTL = 5 * 60 * 1000; // 5 minuti
  }

  /**
   * Calcola K-factor per rating ELO basato sul numero di partite
   */
  calculateKFactor(matches) {
    if (matches < 10) return 40;
    if (matches < 25) return 30;
    if (matches < 50) return 20;
    return 15;
  }

  /**
   * Calcola nuovo rating ELO
   */
  calculateNewRating(playerRating, opponentRating, playerMatches, result) {
    const kFactor = this.calculateKFactor(playerMatches);
    
    // Expected score
    const expectedScore = 1 / (1 + Math.pow(10, (opponentRating - playerRating) / 400));
    
    // Actual score (1 = win, 0.5 = draw, 0 = loss)
    const actualScore = result === 'win' ? 1 : (result === 'draw' ? 0.5 : 0);
    
    // New rating
    const newRating = playerRating + kFactor * (actualScore - expectedScore);
    
    return Math.round(newRating);
  }

  /**
   * Aggiorna rating per una partita completata
   */
  async updateRatings(player1, player2, winner, gameMode, matchStats) {
    if (!this.databaseService || !this.databaseService.usersDb) {
      throw new Error('Database service not available');
    }

    return new Promise((resolve, reject) => {
      const db = this.databaseService.usersDb;
      
      // Ottieni rating attuali
      db.serialize(() => {
        db.all(
          `SELECT nickname, sr_301, sr_501, matches_301, matches_501 
           FROM user_ratings 
           WHERE nickname IN (?, ?)`,
          [player1, player2],
          (err, rows) => {
            if (err) {
              reject(err);
              return;
            }

            // Inizializza rating se non esistono
            const ratings = {};
            rows.forEach(row => {
              ratings[row.nickname] = row;
            });

            if (!ratings[player1]) {
              ratings[player1] = { 
                sr_301: 1500, sr_501: 1500, 
                matches_301: 0, matches_501: 0 
              };
            }
            if (!ratings[player2]) {
              ratings[player2] = { 
                sr_301: 1500, sr_501: 1500, 
                matches_301: 0, matches_501: 0 
              };
            }

            // Calcola nuovi rating
            const ratingField = gameMode === '301' ? 'sr_301' : 'sr_501';
            const matchesField = gameMode === '301' ? 'matches_301' : 'matches_501';
            
            const player1Rating = ratings[player1][ratingField];
            const player2Rating = ratings[player2][ratingField];
            const player1Matches = ratings[player1][matchesField];
            const player2Matches = ratings[player2][matchesField];

            const player1Result = winner === player1 ? 'win' : 'loss';
            const player2Result = winner === player2 ? 'win' : 'loss';

            const newPlayer1Rating = this.calculateNewRating(
              player1Rating, player2Rating, player1Matches, player1Result
            );
            const newPlayer2Rating = this.calculateNewRating(
              player2Rating, player1Rating, player2Matches, player2Result
            );

            // Aggiorna database
            const updateRating = (nickname, newRating, matches) => {
              return new Promise((resolve, reject) => {
                const updateFields = gameMode === '301' ? 
                  'sr_301 = ?, matches_301 = ?' : 
                  'sr_501 = ?, matches_501 = ?';
                
                db.run(
                  `INSERT INTO user_ratings (nickname, ${ratingField}, ${matchesField}, updated_at)
                   VALUES (?, ?, ?, datetime('now'))
                   ON CONFLICT(nickname) DO UPDATE SET
                   ${ratingField} = excluded.${ratingField},
                   ${matchesField} = excluded.${matchesField},
                   updated_at = excluded.updated_at`,
                  [nickname, newRating, matches + 1],
                  (err) => {
                    if (err) reject(err);
                    else resolve();
                  }
                );
              });
            };

            Promise.all([
              updateRating(player1, newPlayer1Rating, player1Matches),
              updateRating(player2, newPlayer2Rating, player2Matches)
            ]).then(() => {
              // Aggiorna anche statistiche
              this.updatePlayerStats(player1, matchStats[player1] || {});
              this.updatePlayerStats(player2, matchStats[player2] || {});
              
              // Invalida cache rating
              this.invalidateRatingCache();
              
              resolve({
                player1: { oldRating: player1Rating, newRating: newPlayer1Rating },
                player2: { oldRating: player2Rating, newRating: newPlayer2Rating }
              });
            }).catch(reject);
          }
        );
      });
    });
  }

  /**
   * Aggiorna statistiche giocatore
   */
  updatePlayerStats(nickname, stats) {
    if (!this.databaseService || !this.databaseService.usersDb) return;

    const db = this.databaseService.usersDb;
    const {
      totalPoints = 0,
      totalDarts = 0,
      pointsFirst9 = 0,
      dartsFirst9 = 0,
      matches = 1
    } = stats;

    db.run(
      `INSERT INTO user_stats 
       (nickname, total_points, total_darts, points_first9, darts_first9, matches, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(nickname) DO UPDATE SET
       total_points = total_points + excluded.total_points,
       total_darts = total_darts + excluded.total_darts,
       points_first9 = points_first9 + excluded.points_first9,
       darts_first9 = darts_first9 + excluded.darts_first9,
       matches = matches + excluded.matches,
       updated_at = excluded.updated_at`,
      [nickname, totalPoints, totalDarts, pointsFirst9, dartsFirst9, matches],
      (err) => {
        if (err) {
          console.error('Errore aggiornamento statistiche:', err);
        }
      }
    );
  }

  /**
   * Ottiene leaderboard con rating combinato
   */
  async getLeaderboard(limit = 50) {
    if (!this.databaseService || !this.databaseService.usersDb) {
      throw new Error('Database service not available');
    }

    return new Promise((resolve, reject) => {
      const cacheKey = `leaderboard_${limit}`;
      const cached = this.ratingCache.get(cacheKey);
      
      if (cached && Date.now() - cached.timestamp < this.RATING_CACHE_TTL) {
        resolve(cached.data);
        return;
      }

      this.databaseService.usersDb.all(
        `SELECT 
          ur.nickname,
          ur.sr_301,
          ur.sr_501,
          ur.matches_301,
          ur.matches_501,
          us.total_points,
          us.total_darts,
          us.matches,
          (
            (SQRT(COALESCE(ur.matches_501, 1)) * COALESCE(ur.sr_501, 1500) +
             SQRT(COALESCE(ur.matches_301, 1)) * COALESCE(ur.sr_301, 1500)) /
            (SQRT(COALESCE(ur.matches_501, 1)) + SQRT(COALESCE(ur.matches_301, 1)))
          ) AS overall_rating,
          CASE 
            WHEN us.total_darts > 0 THEN ROUND((us.total_points * 100.0 / us.total_darts), 2)
            ELSE 0 
          END AS avg_score
        FROM user_ratings ur
        LEFT JOIN user_stats us ON ur.nickname = us.nickname
        WHERE (ur.matches_301 > 0 OR ur.matches_501 > 0)
        ORDER BY overall_rating DESC
        LIMIT ?`,
        [limit],
        (err, rows) => {
          if (err) {
            reject(err);
            return;
          }

          // Aggiungi ranking
          const leaderboard = rows.map((row, index) => ({
            rank: index + 1,
            nickname: row.nickname,
            sr_301: Math.round(row.sr_301 || 1500),
            sr_501: Math.round(row.sr_501 || 1500),
            matches_301: row.matches_301 || 0,
            matches_501: row.matches_501 || 0,
            overall_rating: Math.round(row.overall_rating || 1500),
            total_matches: (row.matches_301 || 0) + (row.matches_501 || 0),
            avg_score: row.avg_score || 0,
            total_points: row.total_points || 0,
            total_darts: row.total_darts || 0
          }));

          // Cache risultato
          this.ratingCache.set(cacheKey, {
            data: leaderboard,
            timestamp: Date.now()
          });

          resolve(leaderboard);
        }
      );
    });
  }

  /**
   * Ottiene profilo rating giocatore
   */
  async getPlayerRating(nickname) {
    if (!this.databaseService || !this.databaseService.usersDb) {
      throw new Error('Database service not available');
    }

    return new Promise((resolve, reject) => {
      const cacheKey = `player_${nickname}`;
      const cached = this.ratingCache.get(cacheKey);
      
      if (cached && Date.now() - cached.timestamp < this.RATING_CACHE_TTL) {
        resolve(cached.data);
        return;
      }

      this.databaseService.usersDb.get(
        `SELECT 
          ur.nickname,
          ur.sr_301,
          ur.sr_501,
          ur.matches_301,
          ur.matches_501,
          us.total_points,
          us.total_darts,
          us.points_first9,
          us.darts_first9,
          us.matches,
          ur.updated_at
        FROM user_ratings ur
        LEFT JOIN user_stats us ON ur.nickname = us.nickname
        WHERE ur.nickname = ?`,
        [nickname],
        (err, row) => {
          if (err) {
            reject(err);
            return;
          }

          if (!row) {
            resolve(null);
            return;
          }

          const profile = {
            nickname: row.nickname,
            sr_301: Math.round(row.sr_301 || 1500),
            sr_501: Math.round(row.sr_501 || 1500),
            matches_301: row.matches_301 || 0,
            matches_501: row.matches_501 || 0,
            total_matches: (row.matches_301 || 0) + (row.matches_501 || 0),
            total_points: row.total_points || 0,
            total_darts: row.total_darts || 0,
            avg_score: row.total_darts > 0 ? 
              Math.round((row.total_points * 100.0 / row.total_darts) * 100) / 100 : 0,
            avg_first9: row.darts_first9 > 0 ? 
              Math.round((row.points_first9 * 100.0 / row.darts_first9) * 100) / 100 : 0,
            updated_at: row.updated_at
          };

          // Calcola overall rating
          if (profile.total_matches > 0) {
            profile.overall_rating = Math.round(
              (Math.sqrt(profile.matches_501 || 1) * profile.sr_501 +
               Math.sqrt(profile.matches_301 || 1) * profile.sr_301) /
              (Math.sqrt(profile.matches_501 || 1) + Math.sqrt(profile.matches_301 || 1))
            );
          } else {
            profile.overall_rating = 1500;
          }

          // Cache risultato
          this.ratingCache.set(cacheKey, {
            data: profile,
            timestamp: Date.now()
          });

          resolve(profile);
        }
      );
    });
  }

  /**
   * Calcola statistiche match
   */
  calculateMatchStats(matchData) {
    if (!matchData || !matchData.legs) return {};

    const stats = {};
    
    matchData.legs.forEach(leg => {
      leg.throws?.forEach(throwData => {
        if (!stats[throwData.player]) {
          stats[throwData.player] = {
            totalPoints: 0,
            totalDarts: 0,
            pointsFirst9: 0,
            dartsFirst9: 0,
            throws: 0,
            finishes: 0,
            averages: []
          };
        }

        const playerStats = stats[throwData.player];
        const points = throwData.darts?.reduce((sum, dart) => sum + (dart.score || 0), 0) || 0;
        const dartsCount = throwData.darts?.length || 0;

        playerStats.totalPoints += points;
        playerStats.totalDarts += dartsCount;
        playerStats.throws++;

        // First 9 darts stats
        if (playerStats.throws <= 3) {
          playerStats.pointsFirst9 += points;
          playerStats.dartsFirst9 += dartsCount;
        }

        // Check for finish
        if (throwData.finished) {
          playerStats.finishes++;
        }

        // Calcola average per questo throw
        if (dartsCount > 0) {
          playerStats.averages.push(points * 3 / dartsCount);
        }
      });
    });

    // Calcola medie finali
    Object.values(stats).forEach(playerStats => {
      playerStats.average = playerStats.totalDarts > 0 ? 
        Math.round((playerStats.totalPoints * 3 / playerStats.totalDarts) * 100) / 100 : 0;
      
      playerStats.first9Average = playerStats.dartsFirst9 > 0 ? 
        Math.round((playerStats.pointsFirst9 * 3 / playerStats.dartsFirst9) * 100) / 100 : 0;
    });

    return stats;
  }

  /**
   * Invalida cache rating
   */
  invalidateRatingCache() {
    this.ratingCache.clear();
  }

  /**
   * Cleanup cache scaduta
   */
  cleanupCache() {
    const now = Date.now();
    for (const [key, entry] of this.ratingCache.entries()) {
      if (now - entry.timestamp > this.RATING_CACHE_TTL) {
        this.ratingCache.delete(key);
      }
    }
  }

  /**
   * Ottiene statistiche del servizio
   */
  getStats() {
    return {
      cacheSize: this.ratingCache.size,
      cacheTtl: this.RATING_CACHE_TTL
    };
  }

  /**
   * Importa match completato e aggiorna rating
   */
  async importCompletedMatch(matchData) {
    try {
      // Valida dati match
      if (!matchData.players || matchData.players.length < 2) {
        throw new Error('Invalid match data: insufficient players');
      }

      const [player1, player2] = matchData.players.map(p => p.nickname);
      const winner = matchData.winner;
      const gameMode = matchData.settings?.gameMode || '501';

      // Calcola statistiche
      const matchStats = this.calculateMatchStats(matchData);

      // Aggiorna rating
      const ratingChanges = await this.updateRatings(
        player1, player2, winner, gameMode, matchStats
      );

      console.log(`Match imported: ${player1} vs ${player2}, winner: ${winner}`);
      console.log('Rating changes:', ratingChanges);

      return {
        success: true,
        ratingChanges,
        matchStats
      };

    } catch (error) {
      console.error('Error importing match:', error);
      throw error;
    }
  }

  /**
   * Reset ratings (per nuova stagione)
   */
  async resetRatings(season = null) {
    if (!this.databaseService || !this.databaseService.usersDb) {
      throw new Error('Database service not available');
    }

    return new Promise((resolve, reject) => {
      this.databaseService.usersDb.serialize(() => {
        // Backup current ratings se c'è una stagione
        if (season) {
          this.databaseService.usersDb.run(
            `INSERT INTO rating_season_results 
             (season_id, nickname, sr_301, sr_501, matches_301, matches_501, overall, created_at)
             SELECT ?, nickname, sr_301, sr_501, matches_301, matches_501,
                    (SQRT(COALESCE(matches_501,1)) * COALESCE(sr_501,1500) + 
                     SQRT(COALESCE(matches_301,1)) * COALESCE(sr_301,1500)) /
                    (SQRT(COALESCE(matches_501,1)) + SQRT(COALESCE(matches_301,1))),
                    datetime('now')
             FROM user_ratings`,
            [season],
            (err) => {
              if (err) console.error('Error backing up ratings:', err);
            }
          );
        }

        // Reset ratings to default
        this.databaseService.usersDb.run(
          'UPDATE user_ratings SET sr_301 = 1500, sr_501 = 1500, matches_301 = 0, matches_501 = 0',
          [],
          (err) => {
            if (err) {
              reject(err);
            } else {
              this.invalidateRatingCache();
              resolve();
            }
          }
        );
      });
    });
  }
}