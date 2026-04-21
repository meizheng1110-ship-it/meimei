const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const PORT = 8080;
const ROOT = __dirname;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".map": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".bcmap": "application/octet-stream",
  ".ftl": "text/plain; charset=utf-8",
};

function send404(res, msg = "Not Found") {
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(msg);
}

function send500(res, msg = "Server Error") {
  res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(msg);
}

function safeJoin(base, target) {
  const targetPath = "." + decodeURIComponent(target);
  const finalPath = path.normalize(path.join(base, targetPath));
  if (!finalPath.startsWith(base)) return null;
  return finalPath;
}

async function proxyPdf(reqUrl, res) {
  const fileId = reqUrl.searchParams.get("id");
  console.log("[pdf-proxy] fileId =", fileId);

  if (!fileId) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Missing id");
    return;
  }

  const driveUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
  console.log("[pdf-proxy] driveUrl =", driveUrl);

  try {
    const r = await fetch(driveUrl, {
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0",
      },
    });

    console.log("[pdf-proxy] status =", r.status, r.statusText);
    console.log("[pdf-proxy] content-type =", r.headers.get("content-type"));

    if (!r.ok) {
      const text = await r.text().catch(() => "");
      console.log("[pdf-proxy] error body =", text.slice(0, 500));
      res.writeHead(r.status, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`Drive fetch failed: ${r.status}`);
      return;
    }

    const arrayBuffer = await r.arrayBuffer();

    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    });

    res.end(Buffer.from(arrayBuffer));
  } catch (err) {
    console.error("[pdf-proxy] error =", err);
    send500(res, "Proxy error: " + err.message);
  }
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url, `http://${req.headers.host}`);

  if (reqUrl.pathname === "/pdf-proxy") {
    await proxyPdf(reqUrl, res);
    return;
  }

  let pathname = reqUrl.pathname;
  if (pathname === "/") pathname = "/index.html";

  const filePath = safeJoin(ROOT, pathname);
  if (!filePath) {
    send404(res);
    return;
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      send404(res);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME[ext] || "application/octet-stream";

    res.writeHead(200, { "Content-Type": mime });
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, () => {
  console.log(`Server running at http://127.0.0.1:${PORT}`);
});