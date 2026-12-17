// Role-based access control (RBAC). Use AFTER authenticate:
//
//   router.get('/x', authenticate, authorize('ADMIN'), handler)
//   router.post('/y', authenticate, authorize('THEATRE_OWNER', 'ADMIN'), handler)
//
// 401 = "I don't know who you are"      (authenticate)
// 403 = "I know who you are, but no"    (authorize)

const AppError = require('../utils/AppError');

function authorize(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required.', 401));
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(new AppError('You do not have permission to perform this action.', 403));
    }

    return next();
  };
}

module.exports = { authorize };