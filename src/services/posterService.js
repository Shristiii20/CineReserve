// Saves and deletes poster image files.
//
// Production note: storing uploads on the app server's disk is fine for development.
// A real deployment would use object storage (S3 or similar) behind a CDN, because
// app servers can be replaced or scaled out and local files wouldn't follow.

const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const AppError = require('../utils/AppError');

const POSTER_DIR = path.join(__dirname, '..', '..', 'public', 'uploads', 'posters');
const PUBLIC_PREFIX = '/uploads/posters/';

// A file's NAME and the Content-Type the browser reports are chosen by the uploader and
// can lie ("malware.exe" renamed to "cat.png"). The first bytes of a real image are fixed
// "magic numbers", so we check those. SVG is deliberately NOT allowed: SVG files can
// contain scripts.
function detectImageType(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(pngSignature)) {
    return 'png';
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'webp';
  }
  return null;
}

// Returns { url } for the saved file. The file NAME is generated here (movie id + random
// hex), never taken from the upload, so path tricks like "../../x" are impossible.
async function saveFile(movieId, buffer) {
  const extension = detectImageType(buffer);
  if (!extension) {
    throw new AppError('Poster must be a JPEG, PNG or WebP image.', 422, [
      { field: 'poster', message: 'Poster must be a JPEG, PNG or WebP image.' },
    ]);
  }

  const filename = `${movieId}-${crypto.randomBytes(8).toString('hex')}.${extension}`;
  await fs.mkdir(POSTER_DIR, { recursive: true });
  await fs.writeFile(path.join(POSTER_DIR, filename), buffer, { flag: 'wx' }); // wx = never overwrite

  return { url: `${PUBLIC_PREFIX}${filename}` };
}

// Deletes a poster file, but only if the URL points at OUR uploads folder (external
// https:// posters are not ours to delete). Failures are logged, never thrown: a leftover
// file is harmless, and it must not break the request that already succeeded.
async function deleteByUrl(url) {
  if (typeof url !== 'string' || !url.startsWith(PUBLIC_PREFIX)) return;

  const filename = path.basename(url);
  try {
    await fs.unlink(path.join(POSTER_DIR, filename));
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.error('Could not delete poster file:', err.message);
    }
  }
}

module.exports = { saveFile, deleteByUrl };