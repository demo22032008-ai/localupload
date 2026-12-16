import hmac
import os
import time
from flask import Flask, abort, jsonify, request, send_from_directory
from werkzeug.exceptions import HTTPException
from werkzeug.utils import safe_join, secure_filename


def _load_dotenv(env_path=None):
    target = env_path or os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    if not os.path.isfile(target):
        return
    with open(target, "r", encoding="utf-8") as handle:
        for raw_line in handle:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip()
            if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
                val = val[1:-1]
            if key:
                os.environ.setdefault(key, val)


_load_dotenv()

UPLOAD_DIR = os.path.abspath(os.environ.get("UPLOAD_DIR", "/mnt/usb/uploads"))
TOKEN = os.environ.get("API_TOKEN", "")
ALLOWED_ORIGIN = os.environ.get("ALLOWED_ORIGIN", "*")
MAX_UPLOAD_BYTES = int(os.environ.get("MAX_UPLOAD_BYTES", str(1024 ** 3)))
HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "5001"))

IMG_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".avif"}

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD_BYTES
os.makedirs(UPLOAD_DIR, exist_ok=True)


def _allowed_origins():
    raw = [o.strip().rstrip("/") for o in ALLOWED_ORIGIN.split(",") if o.strip()]
    return raw or ["*"]


def _resolve_cors_origin(req_origin):
    origins = _allowed_origins()
    if "*" in origins:
        return "*"
    if req_origin:
        normalized = req_origin.strip().rstrip("/")
        if normalized in origins:
            return req_origin.strip()
    return origins[0]


def _extract_token():
    auth = request.headers.get("Authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return request.args.get("t", "").strip()


def _unique_target_path(directory, filename):
    candidate = filename
    path = os.path.join(directory, candidate)
    if not os.path.exists(path):
        return candidate, path

    stamp = int(time.time())
    stem, ext = os.path.splitext(filename)
    counter = 0
    while True:
        suffix = f"_{counter}" if counter else ""
        candidate = f"{stamp}{suffix}_{stem}{ext}"
        path = os.path.join(directory, candidate)
        if not os.path.exists(path):
            return candidate, path
        counter += 1


def _safe_file_path(name):
    joined = safe_join(UPLOAD_DIR, name)
    if not joined:
        return None
    resolved = os.path.abspath(joined)
    if os.path.dirname(resolved) != UPLOAD_DIR:
        return None
    return resolved


@app.after_request
def add_cors_headers(response):
    req_origin = request.headers.get("Origin")
    cors_origin = _resolve_cors_origin(req_origin)
    response.headers["Access-Control-Allow-Origin"] = cors_origin
    if cors_origin != "*":
        response.headers["Vary"] = "Origin"
    response.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, DELETE, OPTIONS"
    if request.method == "OPTIONS":
        response.headers["Access-Control-Max-Age"] = "86400"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.before_request
def authenticate():
    if request.method == "OPTIONS":
        return "", 204
    provided = _extract_token()
    if not TOKEN or not hmac.compare_digest(provided.encode("utf-8"), TOKEN.encode("utf-8")):
        abort(401)


@app.errorhandler(HTTPException)
def handle_http_error(err):
    return jsonify({"ok": False, "error": err.name, "message": err.description}), err.code


@app.route("/api/files", methods=["GET"])
def list_files():
    items = []
    for entry in os.listdir(UPLOAD_DIR):
        full_path = os.path.join(UPLOAD_DIR, entry)
        if os.path.isfile(full_path):
            ext = os.path.splitext(entry)[1].lower()
            items.append({
                "name": entry,
                "size": os.path.getsize(full_path),
                "mtime": os.path.getmtime(full_path),
                "is_img": ext in IMG_EXTENSIONS,
            })
    items.sort(key=lambda item: item["mtime"], reverse=True)
    return jsonify(items)


@app.route("/api/upload", methods=["POST"])
def upload_files():
    incoming = request.files.getlist("files")
    saved = []
    for file_storage in incoming:
        clean_name = secure_filename(file_storage.filename or "")
        if not clean_name:
            continue
        final_name, target_path = _unique_target_path(UPLOAD_DIR, clean_name)
        file_storage.save(target_path)
        saved.append(final_name)

    if not saved:
        return jsonify({"ok": False, "error": "No valid files uploaded"}), 400

    return jsonify({"ok": True, "uploaded": saved, "count": len(saved)})


@app.route("/api/file/<path:name>", methods=["GET"])
def view_file(name):
    return send_from_directory(UPLOAD_DIR, name)


@app.route("/api/download/<path:name>", methods=["GET"])
def download_file(name):
    return send_from_directory(UPLOAD_DIR, name, as_attachment=True)


@app.route("/api/file/<path:name>", methods=["DELETE"])
def delete_file(name):
    target_path = _safe_file_path(name)
    if not target_path or not os.path.isfile(target_path):
        return jsonify({"ok": False, "error": "File not found"}), 404
    os.remove(target_path)
    return jsonify({"ok": True, "deleted": os.path.basename(target_path)})


if __name__ == "__main__":
    app.run(host=HOST, port=PORT, threaded=True)
