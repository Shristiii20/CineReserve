// Receives a single uploaded image in a form field called "poster".
//
// memoryStorage keeps the file in RAM instead of writing it to disk. That lets us inspect
// the actual bytes BEFORE anything is saved, so a rejected upload never touches the disk.
// The size limit is enforced while the file streams in (an oversized upload is cut off,
// not fully received first).

const multer = require('multer');
const AppError = require('../utils/AppError');

const MAX_POSTER_BYTES = 2 * 1024 * 1024; // 2 MB

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_POSTER_BYTES, files: 1 },
}).single('poster');

// Wraps multer so its errors become our consistent JSON errors.
function uploadPoster(req, res, next) {
  upload(req, res, (err) => {
    if (!err) {
      return next();
    }

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(new AppError('Poster must be 2 MB or smaller.', 413, null, 'FILE_TOO_LARGE'));
      }
      return next(new AppError('Invalid upload. Send one image in the "poster" field.', 400));
    }

    return next(err);
  });
}

module.exports = { uploadPoster, MAX_POSTER_BYTES };