const secret = process.env.JWT_SECRET;

if (!secret) {
  throw new Error('JWT_SECRET non configurato: imposta la variabile d\'ambiente per avviare il server.');
}

export const JWT_SECRET = secret;
