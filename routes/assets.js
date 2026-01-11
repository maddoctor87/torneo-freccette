import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const router = express.Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicRoot = path.join(__dirname, '..', 'public', 'images');

const listImages = (folder) => {
  try {
    const dir = path.join(publicRoot, folder);
    const files = fs.readdirSync(dir);
    return files
      .filter(f => /\.(png|jpg|jpeg|gif|webp)$/i.test(f))
      .map(f => `/images/${folder}/${f}`);
  } catch (err) {
    console.error(`Errore lettura ${folder}:`, err.message);
    return [];
  }
};

router.get('/assets/avatars', (_req, res) => {
  res.json({ files: listImages('avatar') });
});

router.get('/assets/banners', (_req, res) => {
  res.json({ files: listImages('banner') });
});

export default router;
