// HTTP layer for the admin area: JSON API handlers and server-rendered pages.

const adminService = require('../services/adminService');
const movieAdminService = require('../services/movieAdminService');
const theatreAdminService = require('../services/theatreAdminService');
const movieService = require('../services/movieService');
const { parseIdParam } = require('../utils/params');

// Who did it and from where (recorded in the audit log).
const contextOf = (req) => ({ actorId: req.user.id, ip: req.ip });

// ------------------------------------------------------------------
// JSON API
// ------------------------------------------------------------------

// GET /api/admin/overview
async function getOverview(req, res) {
  const overview = await adminService.getOverview();
  res.status(200).json({ status: 'success', data: { overview } });
}

// GET /api/admin/movies
async function listMovies(req, res) {
  const result = await movieAdminService.listMovies(req.validatedQuery);
  res.status(200).json({ status: 'success', data: result });
}

// POST /api/admin/movies
async function createMovie(req, res) {
  const movie = await movieAdminService.createMovie(req.body, contextOf(req));
  res.status(201).json({ status: 'success', data: { movie } });
}

// PATCH /api/admin/movies/:id
async function updateMovie(req, res) {
  const movieId = parseIdParam(req.params.id, 'Movie');
  const movie = await movieAdminService.updateMovie(movieId, req.body, contextOf(req));
  res.status(200).json({ status: 'success', data: { movie } });
}

// POST /api/admin/movies/:id/poster   (multipart form, field name "poster")
async function uploadPoster(req, res) {
  const movieId = parseIdParam(req.params.id, 'Movie');
  const result = await movieAdminService.uploadPoster(movieId, req.file, contextOf(req));
  res.status(200).json({ status: 'success', data: result });
}

// GET /api/admin/theatres
async function listTheatres(req, res) {
  const result = await theatreAdminService.listTheatres(req.validatedQuery);
  res.status(200).json({ status: 'success', data: result });
}

// PATCH /api/admin/theatres/:id/approve
async function approveTheatre(req, res) {
  const theatreId = parseIdParam(req.params.id, 'Theatre');
  const theatre = await theatreAdminService.approveTheatre(theatreId, contextOf(req));
  res.status(200).json({ status: 'success', data: { theatre } });
}

// PATCH /api/admin/theatres/:id/reject
async function rejectTheatre(req, res) {
  const theatreId = parseIdParam(req.params.id, 'Theatre');
  const theatre = await theatreAdminService.rejectTheatre(theatreId, req.body.reason, contextOf(req));
  res.status(200).json({ status: 'success', data: { theatre } });
}

// GET /api/admin/audit-logs
async function listAuditLogs(req, res) {
  const result = await adminService.listAuditLogs(req.validatedQuery);
  res.status(200).json({ status: 'success', data: result });
}

// ------------------------------------------------------------------
// Pages
// ------------------------------------------------------------------

const ADMIN_CSS = '/css/admin.css';

// Builds pagination links that keep the current filters.
function buildPageUrl(basePath, applied, page) {
  const params = new URLSearchParams();
  Object.entries(applied).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  });
  params.set('page', String(page));
  return `${basePath}?${params.toString()}`;
}

// GET /admin
async function dashboardPage(req, res) {
  const overview = await adminService.getOverview();
  res.render('admin/dashboard', { title: 'Admin | CineReserve', extraCss: ADMIN_CSS, overview });
}

// GET /admin/movies
async function moviesPage(req, res) {
  const result = await movieAdminService.listMovies(req.validatedQuery);
  res.render('admin/movies', {
    title: 'Manage movies | CineReserve',
    extraCss: ADMIN_CSS,
    movies: result.movies,
    pagination: result.pagination,
    applied: result.applied,
    pageUrl: (page) => buildPageUrl('/admin/movies', result.applied, page),
  });
}

// GET /admin/movies/new
async function newMoviePage(req, res) {
  const options = await movieService.getFilterOptions();
  res.render('admin/movie-form', {
    title: 'Add movie | CineReserve',
    extraCss: ADMIN_CSS,
    movie: null,
    options,
    created: false,
  });
}

// GET /admin/movies/:id/edit
async function editMoviePage(req, res) {
  const movieId = parseIdParam(req.params.id, 'Movie');
  const [movie, options] = await Promise.all([
    movieService.getMovie(movieId),
    movieService.getFilterOptions(),
  ]);

  res.render('admin/movie-form', {
    title: `Edit ${movie.title} | CineReserve`,
    extraCss: ADMIN_CSS,
    movie,
    options,
    created: req.query.created === '1',
  });
}

// GET /admin/theatres
async function theatresPage(req, res) {
  const result = await theatreAdminService.listTheatres(req.validatedQuery);
  res.render('admin/theatres', {
    title: 'Theatre approvals | CineReserve',
    extraCss: ADMIN_CSS,
    theatres: result.theatres,
    pagination: result.pagination,
    applied: result.applied,
    pageUrl: (page) => buildPageUrl('/admin/theatres', result.applied, page),
  });
}

module.exports = {
  getOverview,
  listMovies,
  createMovie,
  updateMovie,
  uploadPoster,
  listTheatres,
  approveTheatre,
  rejectTheatre,
  listAuditLogs,
  dashboardPage,
  moviesPage,
  newMoviePage,
  editMoviePage,
  theatresPage,
};