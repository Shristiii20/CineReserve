// HTTP layer for theatre owners: JSON API handlers and server-rendered pages.
// The logged-in owner's id (req.user.id) is passed into every service call.

const ownerTheatreService = require('../services/ownerTheatreService');
const screenService = require('../services/screenService');
const { parseIdParam } = require('../utils/params');

const contextOf = (req) => ({ ip: req.ip });
const OWNER_CSS = ['/css/admin.css', '/css/owner.css']; // tables/forms from admin.css + seat map styles

// ------------------------------------------------------------------
// JSON API
// ------------------------------------------------------------------

// GET /api/owner/cities
async function listCities(req, res) {
  const { cities } = await ownerTheatreService.getFormOptions();
  res.status(200).json({ status: 'success', data: { cities } });
}

// GET /api/owner/theatres
async function listTheatres(req, res) {
  const theatres = await ownerTheatreService.listMyTheatres(req.user.id);
  res.status(200).json({ status: 'success', data: { theatres } });
}

// POST /api/owner/theatres
async function createTheatre(req, res) {
  const theatre = await ownerTheatreService.registerTheatre(req.user.id, req.body, contextOf(req));
  res.status(201).json({ status: 'success', data: { theatre } });
}

// GET /api/owner/theatres/:id
async function getTheatre(req, res) {
  const theatre = await ownerTheatreService.getMyTheatre(parseIdParam(req.params.id, 'Theatre'), req.user.id);
  res.status(200).json({ status: 'success', data: { theatre } });
}

// PATCH /api/owner/theatres/:id
async function updateTheatre(req, res) {
  const theatre = await ownerTheatreService.updateMyTheatre(
    parseIdParam(req.params.id, 'Theatre'),
    req.user.id,
    req.body,
    contextOf(req)
  );
  res.status(200).json({ status: 'success', data: { theatre } });
}

// POST /api/owner/theatres/:id/screens
async function createScreen(req, res) {
  const screen = await screenService.createScreen(
    parseIdParam(req.params.id, 'Theatre'),
    req.user.id,
    req.body,
    contextOf(req)
  );
  res.status(201).json({ status: 'success', data: { screen } });
}

// GET /api/owner/screens/:id   (screen details + every seat)
async function getScreen(req, res) {
  const screen = await screenService.getScreen(parseIdParam(req.params.id, 'Screen'), req.user.id);
  res.status(200).json({ status: 'success', data: { screen } });
}

// PATCH /api/owner/screens/:id
async function updateScreen(req, res) {
  const screen = await screenService.updateScreen(
    parseIdParam(req.params.id, 'Screen'),
    req.user.id,
    req.body,
    contextOf(req)
  );
  res.status(200).json({ status: 'success', data: { screen } });
}

// PUT /api/owner/screens/:id/layout   (rebuild the whole grid; only if the screen has no shows)
async function regenerateLayout(req, res) {
  const screen = await screenService.regenerateLayout(
    parseIdParam(req.params.id, 'Screen'),
    req.user.id,
    req.body,
    contextOf(req)
  );
  res.status(200).json({ status: 'success', data: { screen } });
}

// PATCH /api/owner/screens/:id/seats
async function updateSeats(req, res) {
  const result = await screenService.updateSeats(
    parseIdParam(req.params.id, 'Screen'),
    req.user.id,
    req.body.seats,
    contextOf(req)
  );
  res.status(200).json({ status: 'success', data: result });
}

// ------------------------------------------------------------------
// Pages
// ------------------------------------------------------------------

// GET /owner
async function dashboardPage(req, res) {
  const theatres = await ownerTheatreService.listMyTheatres(req.user.id);
  res.render('owner/dashboard', { title: 'My theatres | CineReserve', extraCss: OWNER_CSS, theatres });
}

// GET /owner/theatres/new
async function newTheatrePage(req, res) {
  const { cities } = await ownerTheatreService.getFormOptions();
  res.render('owner/theatre-form', {
    title: 'Register theatre | CineReserve',
    extraCss: OWNER_CSS,
    theatre: null,
    cities,
  });
}

// GET /owner/theatres/:id
async function theatrePage(req, res) {
  const theatre = await ownerTheatreService.getMyTheatre(parseIdParam(req.params.id, 'Theatre'), req.user.id);
  res.render('owner/theatre', {
    title: `${theatre.name} | CineReserve`,
    extraCss: OWNER_CSS,
    theatre,
    created: req.query.created === '1',
  });
}

// GET /owner/theatres/:id/edit
async function editTheatrePage(req, res) {
  const theatreId = parseIdParam(req.params.id, 'Theatre');
  const [theatre, { cities }] = await Promise.all([
    ownerTheatreService.getMyTheatre(theatreId, req.user.id),
    ownerTheatreService.getFormOptions(),
  ]);
  res.render('owner/theatre-form', {
    title: `Edit ${theatre.name} | CineReserve`,
    extraCss: OWNER_CSS,
    theatre,
    cities,
  });
}

// GET /owner/theatres/:id/screens/new
async function newScreenPage(req, res) {
  const theatreId = parseIdParam(req.params.id, 'Theatre');
  const [theatre, options] = await Promise.all([
    ownerTheatreService.getMyTheatre(theatreId, req.user.id),
    ownerTheatreService.getFormOptions(),
  ]);
  res.render('owner/screen-new', {
    title: `Add screen | ${theatre.name} | CineReserve`,
    extraCss: OWNER_CSS,
    theatre,
    categories: options.categories,
    formats: options.formats,
  });
}

// GET /owner/screens/:id
async function screenPage(req, res) {
  const screenId = parseIdParam(req.params.id, 'Screen');
  const [screen, options] = await Promise.all([
    screenService.getScreen(screenId, req.user.id),
    ownerTheatreService.getFormOptions(),
  ]);
  res.render('owner/screen', {
    title: `${screen.name} | ${screen.theatreName} | CineReserve`,
    extraCss: OWNER_CSS,
    screen,
    categories: options.categories,
    formats: options.formats,
  });
}

module.exports = {
  listCities,
  listTheatres,
  createTheatre,
  getTheatre,
  updateTheatre,
  createScreen,
  getScreen,
  updateScreen,
  regenerateLayout,
  updateSeats,
  dashboardPage,
  newTheatrePage,
  theatrePage,
  editTheatrePage,
  newScreenPage,
  screenPage,
};