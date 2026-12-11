const express = require("express");
const Permission = require("../models/Permission");
const { authenticate, requirePermission } = require("../middleware/auth");
const { escapeRegex } = require("../utils/http");

const router = express.Router();
router.use(authenticate);

router.get("/", requirePermission("permissions:read"), async (req, res) => {
  const filter = {};
  if (typeof req.query.resource === "string" && req.query.resource)
    filter.resource = { $regex: `^${escapeRegex(req.query.resource)}$` };
  const items = await Permission.find(filter).sort({ resource: 1, code: 1 });
  res.json({
    data: items.map((p) => ({ code: p.code, resource: p.resource, action: p.action, description: p.description })),
    meta: { totalItems: items.length },
  });
});

module.exports = router;
