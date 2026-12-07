// Nơi DUY NHẤT mount router của các module. Mỗi module export một express.Router().
// Thêm module mới: tạo src/modules/<tên>/<tên>.routes.js rồi thêm một dòng router.use() bên dưới.
// Thứ tự: route cụ thể trước, route có tham số chung (/:slug) sau.
const express = require('express');

const router = express.Router();

router.use(require('../modules/pages/pages.routes'));
router.use(require('../modules/events/events.routes'));
// router.use(require('../modules/auth/auth.routes'));          // P4.01
// router.use(require('../modules/tickets/tickets.routes'));    // P4.04, P4.07
// router.use(require('../modules/payments/payments.routes'));  // P4.05
// router.use(require('../modules/vod/vod.routes'));            // P3.06, P3.07
// router.use(require('../modules/users/users.routes'));        // P4.08, P4.09
// router.use(require('../modules/notifications/notifications.routes')); // P4.11, P6.06
// router.use(require('../modules/agent/agent.routes'));        // P1.05, P1.06
// router.use(require('../modules/qa/qa.routes'));              // P6.07
// router.use(require('../modules/support/support.routes'));    // P6.05
// router.use(require('../modules/organizer/organizer.routes')); // P5.x
// router.use(require('../modules/admin/admin.routes'));        // P6.08, P6.09

module.exports = router;
