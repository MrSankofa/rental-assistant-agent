"use strict";

const fs = require("node:fs");
const path = require("node:path");

const MIME = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2"
});

function isAngularStaffPath(pathname) {
  return pathname === "/staff-v3" ||
    pathname.startsWith("/staff-v3/");
}

function resolveAngularStaffAsset(root, pathname) {
  if (!isAngularStaffPath(pathname)) return null;

  if (pathname === "/staff-v3") {
    return { redirect: "/staff-v3/" };
  }

  const filename =
    pathname === "/staff-v3/"
      ? "index.html"
      : pathname.slice("/staff-v3/".length);

  // Only explicitly supported top-level build assets.
  // No nested paths, source maps or arbitrary files.
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(filename)) {
    return null;
  }

  if (filename.includes("..")) return null;

  const extension = path.extname(filename);

  if (!Object.prototype.hasOwnProperty.call(
    MIME, extension
  )) return null;

  if (extension === ".html" &&
      filename !== "index.html") return null;

  const base = path.resolve(root);
  const file = path.resolve(base, filename);

  if (path.dirname(file) !== base) return null;

  try {
    const info = fs.lstatSync(file);

    if (!info.isFile() || info.isSymbolicLink()) {
      return null;
    }

    return {
      file,
      contentType: MIME[extension],
      size: info.size
    };
  } catch (_) {
    return null;
  }
}

function serveAngularStaffAsset({
  req,
  res,
  pathname,
  root,
  privateStaffMode,
  enabled
}) {
  if (!isAngularStaffPath(pathname)) {
    return false;
  }

  const reject = () => {
    res.writeHead(404, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });

    res.end(JSON.stringify({ error: "Not found" }));
    return true;
  };

  if (privateStaffMode !== true ||
      enabled !== true ||
      req.method !== "GET") {
    return reject();
  }

  const asset = resolveAngularStaffAsset(
    root,
    pathname
  );

  if (!asset) return reject();

  if (asset.redirect) {
    res.writeHead(308, {
      Location: asset.redirect,
      "Cache-Control": "no-store"
    });

    res.end();
    return true;
  }

  res.writeHead(200, {
    "Content-Type": asset.contentType,
    "Content-Length": asset.size,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY"
  });

  const stream = fs.createReadStream(asset.file);

  stream.on("error", () => res.destroy());
  stream.pipe(res);

  return true;
}

module.exports = {
  isAngularStaffPath,
  resolveAngularStaffAsset,
  serveAngularStaffAsset
};
