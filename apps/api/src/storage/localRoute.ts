import { Router } from "express";
import fs from "node:fs";
import path from "node:path";
import { verifyAccessToken } from "../utils/jwt.js";
import { prisma } from "../database/prisma.js";
import { resolveLocalObjectPath } from "./index.js";
import { unauthorized, notFound, forbidden } from "../utils/errors.js";
import { env } from "../config/env.js";

export const localStorageRouter: Router = Router();

// Serves objects from the local storage driver. Access requires a short-lived
// access token (same JWT as the API) plus a valid session, and the object must
// belong to the token's user.
localStorageRouter.get("/local/:key", async (req, res, next) => {
  try {
    if (env.STORAGE_DRIVER !== "local") throw notFound("Local storage route disabled");

    const token = typeof req.query.token === "string" ? req.query.token : null;
    if (!token) throw unauthorized("Missing access token");
    const payload = await verifyAccessToken(token);
    if (!payload) throw unauthorized("Invalid or expired token");

    const session = await prisma.session.findUnique({
      where: { id: payload.sid },
      select: { revokedAt: true, expiresAt: true, user: { select: { deletedAt: true } } },
    });
    if (!session || session.revokedAt || session.expiresAt < new Date() || session.user.deletedAt) {
      throw unauthorized("Session expired");
    }

    let objectKey: string;
    try {
      objectKey = decodeURIComponent(req.params.key);
    } catch {
      throw notFound("Object not found");
    }
    // The :key param is a single path segment; the caller encodes the whole
    // object key (including slashes) with encodeURIComponent.
    const asset = await prisma.asset.findFirst({
      where: { objectKey },
      select: { userId: true, mimeType: true, status: true },
    });
    if (!asset) throw notFound("Object not found");
    if (asset.userId !== payload.sub) throw forbidden();
    if (asset.status === "DELETED") throw notFound("Object not found");

    const filePath = resolveLocalObjectPath(objectKey);
    if (!fs.existsSync(filePath)) throw notFound("Object missing in storage");

    const stat = fs.statSync(filePath);
    res.setHeader("Content-Type", asset.mimeType ?? "application/octet-stream");
    res.setHeader("Content-Length", stat.size);
    res.setHeader("Cache-Control", "private, max-age=60");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const ext = path.extname(filePath).toLowerCase();
    if ([".html", ".svg"].includes(ext)) {
      res.setHeader("Content-Security-Policy", "sandbox");
    }
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    next(err);
  }
});
