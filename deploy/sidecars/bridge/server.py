#!/usr/bin/env python3
"""Pont HTTP privé d'un sidecar bancaire (bnp, fortuneo ou bourso).

Le conteneur n'expose que cette API, protégée par une clé propre au sidecar.
Aucun mot de passe, code secret ou identifiant complet n'est journalisé.
Les CLI sont lancés avec un environnement filtré et un répertoire temporaire
privé (0700) supprimé à la fin de chaque tâche.
"""

import calendar
import hmac
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BANK = os.environ.get("SIDECAR_BANK", "").strip().lower()
API_KEY = os.environ.get("SIDECAR_API_KEY", "").strip()
HOST = os.environ.get("SIDECAR_HOST", "0.0.0.0")
try:
    PORT = int(os.environ.get("SIDECAR_PORT", "8080"))
except ValueError:
    PORT = 8080

MAX_BODY_BYTES = 64 * 1024
MAX_CONCURRENT_JOBS = 4
MAX_RETAINED_JOBS = 64
JOB_TTL_SECONDS = 15 * 60
POLL_SECONDS = 0.1
KILL_GRACE_SECONDS = 0.5
REDACTED = "***"

BANKS = {
    "bnp": {
        "prefix": "BNP",
        "cli_label": "bnp-direct",
        "cancel_label": "Synchronisation BNP",
        "error_code": "BNP_SIDECAR_ERROR",
        "invalid_output_code": "BNP_INVALID_OUTPUT",
        "invalid_output_message": (
            "Sortie JSON invalide du sidecar BNP (export interrompu ou illisible)."
        ),
        "cli_path": os.environ.get("BNP_CLI_PATH", "/usr/local/bin/bnp-direct"),
        "mfa_timeout_seconds": 180,
        "timeout_ms": 300000,
    },
    "fortuneo": {
        "prefix": "FORTUNEO",
        "cli_label": "fortuneo-sidecar",
        "cancel_label": "Synchronisation Fortuneo",
        "error_code": "FORTUNEO_SIDECAR_ERROR",
        "invalid_output_code": "FORTUNEO_INVALID_OUTPUT",
        "invalid_output_message": (
            "Sortie JSON invalide du sidecar Fortuneo (export interrompu ou illisible)."
        ),
        "cli_path": os.environ.get(
            "FORTUNEO_CLI_PATH", "/usr/local/bin/fortuneo-sidecar"
        ),
        "mfa_timeout_seconds": 180,
        "timeout_ms": 300000,
    },
    "bourso": {
        "prefix": "BOURSO",
        "cli_label": "bourso-cli",
        "cancel_label": "Synchronisation BoursoBank",
        "error_code": "BOURSO_SIDECAR_ERROR",
        "invalid_output_code": "BOURSO_INVALID_OUTPUT",
        "invalid_output_message": "Sortie illisible du sidecar BoursoBank.",
        "cli_path": os.environ.get("BOURSO_CLI_PATH", "/usr/local/bin/bourso-cli"),
        "timeout_ms": 300000,
        "max_output_bytes": 10 * 1024 * 1024,
    },
}

MFA_REQUEST_SCHEMA = "bnp-sidecar/mfa-request/v1"
MFA_RESPONSE_SCHEMA = "bnp-sidecar/mfa-response/v1"
OTP_REQUEST_SCHEMA = "fortuneo-sidecar/otp-request/v1"
OTP_RESPONSE_SCHEMA = "fortuneo-sidecar/otp-response/v1"

CUSTOMER_ID_RE = re.compile(r"^[0-9]{7,10}$")
BNP_PASSWORD_RE = re.compile(r"^[0-9]{6}$")
SINCE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
ACCOUNT_ID_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,128}$")
BNP_CODE_RE = re.compile(r"^[0-9]{4,10}$")
FORTUNEO_CODE_RE = re.compile(r"^[0-9]{4,8}$")

BOURSO_MFA_RE = re.compile(
    r"(open the BoursoBank app and validate|attente de la notification|scan the latest qr code)",
    re.IGNORECASE,
)
BOURSO_QR_LINE_RE = re.compile(
    r"^(?=.*[\u2588\u2580\u2584])[\u2588\u2580\u2584 ]{12,}$"
)

ENV_ALLOWLIST = {
    "PATH",
    "TMPDIR",
    "TMP",
    "TEMP",
    "LANG",
    "LANGUAGE",
    "LC_ALL",
    "LC_CTYPE",
    "TZ",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "ALL_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
    "all_proxy",
    "RUST_LOG",
    "RUST_BACKTRACE",
}

JOBS = {}
JOBS_LOCK = threading.Lock()


class ApiError(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def positive_int_env(name, fallback):
    try:
        value = int(os.environ.get(name, ""))
    except ValueError:
        return fallback
    return value if value > 0 else fallback


def redact_value(value, secrets):
    if isinstance(value, str):
        result = value
        for secret in secrets:
            if secret:
                result = result.replace(secret, REDACTED)
        return result
    if isinstance(value, list):
        return [redact_value(item, secrets) for item in value]
    if isinstance(value, dict):
        return {
            str(key): redact_value(item, secrets)
            for key, item in value.items()
        }
    return value


def parse_cli_error(stderr_text):
    source = str(stderr_text or "").strip()
    index = len(source)
    while True:
        index = source.rfind("{", 0, index)
        if index < 0:
            return None
        try:
            parsed = json.loads(source[index:])
        except ValueError:
            continue
        if isinstance(parsed, dict) and isinstance(parsed.get("error"), dict):
            return parsed["error"]


def extract_bourso_qr_code(text):
    best = []
    current = []
    for line in str(text or "").splitlines():
        candidate = line.replace("\r", "")
        if len(candidate) >= 12 and BOURSO_QR_LINE_RE.match(candidate):
            current.append(candidate)
        else:
            if len(current) > len(best):
                best = current
            current = []
    if len(current) > len(best):
        best = current
    if len(best) < 8:
        return None
    width = max(len(line) for line in best)
    return "\n".join(line.ljust(width) for line in best)


def write_private_json(directory, filename, payload):
    target = Path(directory) / filename
    if target.is_symlink():
        raise ValueError("unsafe broker file")
    temporary = Path(directory) / f".{filename}.{uuid.uuid4().hex}.tmp"
    fd = None
    try:
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            fd = None
            json.dump(payload, handle)
        os.chmod(temporary, 0o600)
        os.replace(temporary, target)
    except Exception:
        if fd is not None:
            try:
                os.close(fd)
            except OSError:
                pass
        try:
            temporary.unlink()
        except OSError:
            pass
        raise


def read_private_json(directory, filename):
    if not directory:
        return None
    target = Path(directory) / filename
    try:
        raw = target.read_text(encoding="utf-8")
    except OSError:
        return None
    try:
        parsed = json.loads(raw)
    except ValueError:
        return None
    return parsed if isinstance(parsed, dict) else None


def public_bnp_challenge(raw):
    if not raw or raw.get("schema") != MFA_REQUEST_SCHEMA or not raw.get("id"):
        return None
    page = raw.get("page") if isinstance(raw.get("page"), dict) else {}
    query_keys = page.get("queryKeys")
    actions = []
    if isinstance(raw.get("actions"), list):
        for action in raw.get("actions"):
            if isinstance(action, dict) and isinstance(action.get("index"), int):
                if isinstance(action.get("index"), bool):
                    continue
                actions.append(
                    {
                        "index": action.get("index"),
                        "label": str(action.get("label") or "")[:200],
                        "kind": str(action.get("kind") or ""),
                    }
                )
    return {
        "id": str(raw.get("id")),
        "kind": str(raw.get("kind") or "unknown"),
        "page": {
            "host": str(page.get("host") or ""),
            "path": str(page.get("path") or ""),
            "queryKeys": [str(item) for item in query_keys]
            if isinstance(query_keys, list)
            else [],
        },
        "codeRequired": bool(raw.get("codeRequired")),
        "actions": actions,
    }


def public_fortuneo_challenge(raw):
    if not raw or raw.get("schema") != OTP_REQUEST_SCHEMA or not raw.get("id"):
        return None
    return {
        "id": str(raw.get("id")),
        "kind": str(raw.get("kind") or "sms"),
        "label": str(raw.get("label") or "Entrez le code reçu par SMS")[:200],
        "codeRequired": raw.get("codeRequired") is not False,
    }


def public_challenge(challenge, bank):
    if not challenge:
        return None
    if bank == "bnp":
        return {
            "kind": challenge["kind"],
            "page": challenge["page"],
            "codeRequired": challenge["codeRequired"],
            "actions": challenge["actions"],
        }
    if bank == "fortuneo":
        return {
            "kind": challenge["kind"],
            "label": challenge["label"],
            "codeRequired": challenge["codeRequired"],
        }
    return None


def build_cli_env(job, extra=None):
    env = {}
    for key, value in os.environ.items():
        if key in ENV_ALLOWLIST or key.startswith("LC_"):
            env[key] = value
        elif job.bank == "bourso" and (
            key.startswith("BOURSO_") or key.startswith("LC_")
        ):
            env[key] = value
    env["HOME"] = str(job.home_dir)
    env["TMPDIR"] = "/tmp"
    if extra:
        env.update(extra)
    return env


def kill_process_group(proc):
    if proc is None or proc.poll() is not None:
        return
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError, OSError):
        try:
            proc.kill()
        except OSError:
            pass


class Job:
    def __init__(self, bank, config, root_dir, payload, secrets, args, env, stdin_text,
                 timeout_ms, max_output_bytes):
        self.id = str(uuid.uuid4())
        self.bank = bank
        self.config = config
        self.dir = Path(root_dir) / "work"
        self.home_dir = Path(root_dir)
        self.secrets = secrets
        self.args = args
        self.env = env
        self.stdin_text = stdin_text
        self.timeout_ms = timeout_ms
        self.max_output_bytes = max_output_bytes
        self.lock = threading.RLock()
        self.proc = None
        self.status = "running"
        self.created_at = now_iso()
        self.updated_at = self.created_at
        self.challenge_full = None
        self.challenge_dirty = False
        self.qr_code = None
        self.mfa_required = False
        self.message = None
        self.result = None
        self.error = None
        self.code = None
        self.details = None
        self.cancelled = False
        self.cancel_requested_at = None
        self.timed_out = False
        self.output_limit = False
        self.stdout = b""
        self.stderr = b""
        self.scan_tail = ""
        self.mfa_tail = ""
        self.thread = None

    def default_password(self):
        return self.secrets[0] if self.secrets else None


def refresh_challenge(job):
    if job.bank not in ("bnp", "fortuneo"):
        return None
    if job.bank == "bnp":
        raw = read_private_json(job.dir, "mfa-request.json")
        challenge = public_bnp_challenge(raw)
    else:
        raw = read_private_json(job.dir, "otp-request.json")
        challenge = public_fortuneo_challenge(raw)
    with job.lock:
        job.challenge_full = challenge
        if challenge:
            job.challenge_dirty = True
            job.updated_at = now_iso()
    return challenge


def reader_loop(job, stream, name):
    buffer = bytearray()
    try:
        while True:
            chunk = stream.read(8192)
            if not chunk:
                break
            with job.lock:
                if job.output_limit:
                    continue
                if len(buffer) + len(chunk) > job.max_output_bytes:
                    job.output_limit = True
                    kill_process_group(job.proc)
                    continue
                buffer.extend(chunk)
                if job.bank == "bourso":
                    decoded = chunk.decode("utf-8", "replace")
                    job.mfa_tail = (job.mfa_tail + decoded)[-65536:]
                    if name == "stdout":
                        tail = (job.scan_tail + decoded)[-65536:]
                        job.scan_tail = tail
                        qr_code = extract_bourso_qr_code(tail)
                        if qr_code and qr_code != job.qr_code:
                            job.qr_code = qr_code
                            job.mfa_required = False
                            job.message = (
                                "Scannez le QR code avec l'application BoursoBank, "
                                "puis validez la connexion."
                            )
                            job.updated_at = now_iso()
                    if not job.qr_code and BOURSO_MFA_RE.search(job.mfa_tail):
                        if not job.mfa_required:
                            job.mfa_required = True
                            job.message = (
                                "Validez la connexion dans l'application BoursoBank."
                            )
                            job.updated_at = now_iso()
    except (OSError, ValueError):
        pass
    finally:
        with job.lock:
            if name == "stdout":
                job.stdout = bytes(buffer)
            else:
                job.stderr = bytes(buffer)


def finish_job(job, returncode):
    stdout_text = job.stdout.decode("utf-8", "replace")
    stderr_text = job.stderr.decode("utf-8", "replace")
    config = job.config
    secrets = list(job.secrets)
    status = "error"
    error = None
    code = None
    details = None
    result = None
    cancel_message = f"{config['cancel_label']} annulée."
    try:
        if job.cancelled:
            status = "cancelled"
            code = "CANCELLED"
            error = cancel_message
        elif job.timed_out:
            error = f"{config['cli_label']} n'a pas répondu en {job.timeout_ms} ms"
            code = "SIDECAR_TIMEOUT"
        elif job.output_limit:
            error = (
                f"{config['cli_label']} a dépassé la limite de "
                f"{job.max_output_bytes} octets"
            )
            code = "SIDECAR_OUTPUT_LIMIT"
        elif returncode != 0:
            parsed = parse_cli_error(stderr_text)
            if parsed:
                message = (
                    parsed.get("message")
                    or stderr_text.strip()
                    or f"{config['cli_label']} exit {returncode}"
                )
                code = parsed.get("code") or config["error_code"]
                details = parsed.get("details")
            else:
                message = (
                    stderr_text.strip()
                    or stdout_text.strip()
                    or f"{config['cli_label']} exit {returncode}"
                )
                code = config["error_code"]
            error = redact_value(str(message), secrets)
            details = redact_value(details, secrets) if details is not None else None
        else:
            if job.bank in ("bnp", "fortuneo"):
                try:
                    payload = json.loads(stdout_text)
                except ValueError:
                    status = "error"
                    code = config["invalid_output_code"]
                    error = config["invalid_output_message"]
                else:
                    if not isinstance(payload, dict):
                        status = "error"
                        code = config["invalid_output_code"]
                        error = config["invalid_output_message"]
                    else:
                        status = "success"
                        result = {"payload": payload}
            else:
                status = "success"
                result = {"stdout": stdout_text, "stderr": stderr_text}
    finally:
        with job.lock:
            job.status = status
            job.result = result
            job.error = error
            job.code = code
            job.details = details
            job.challenge_full = None
            job.message = (
                f"{config['cancel_label']} terminée."
                if status == "success"
                else job.message
            )
            job.updated_at = now_iso()
            job.secrets = []
        try:
            if job.dir.exists():
                for child in job.dir.rglob("*"):
                    try:
                        if child.is_file() or child.is_symlink():
                            child.chmod(0o600)
                    except OSError:
                        pass
            shutil.rmtree(job.home_dir, ignore_errors=True)
        except OSError:
            pass


def run_job(job):
    try:
        job.dir.mkdir(parents=True, mode=0o700, exist_ok=True)
        job.home_dir.mkdir(parents=True, mode=0o700, exist_ok=True)
        env = build_cli_env(job, extra=job.env)
        job.proc = subprocess.Popen(
            job.args,
            cwd=str(job.dir),
            env=env,
            stdin=subprocess.PIPE if job.stdin_text is not None else subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            start_new_session=True,
            bufsize=0,
        )
    except OSError as error:
        with job.lock:
            job.status = "error"
            job.code = job.config["error_code"]
            job.error = redact_value(
                f"Impossible de lancer {job.config['cli_label']}: {error}",
                job.secrets,
            )
            job.updated_at = now_iso()
            job.challenge_full = None
            job.secrets = []
        shutil.rmtree(job.home_dir, ignore_errors=True)
        return

    stdout_thread = threading.Thread(
        target=reader_loop, args=(job, job.proc.stdout, "stdout"), daemon=True
    )
    stderr_thread = threading.Thread(
        target=reader_loop, args=(job, job.proc.stderr, "stderr"), daemon=True
    )
    stdout_thread.start()
    stderr_thread.start()

    if job.stdin_text is not None and job.proc.stdin is not None:
        def write_stdin():
            try:
                job.proc.stdin.write(job.stdin_text.encode("utf-8"))
                job.proc.stdin.close()
            except (BrokenPipeError, OSError):
                pass

        threading.Thread(target=write_stdin, daemon=True).start()

    deadline = time.monotonic() + job.timeout_ms / 1000.0
    while job.proc.poll() is None:
        now = time.monotonic()
        if now >= deadline:
            with job.lock:
                job.timed_out = True
            kill_process_group(job.proc)
            break
        if job.bank in ("bnp", "fortuneo"):
            refresh_challenge(job)
        with job.lock:
            should_kill = (
                job.cancelled
                and job.cancel_requested_at is not None
                and now - job.cancel_requested_at >= KILL_GRACE_SECONDS
            )
        if should_kill:
            kill_process_group(job.proc)
            break
        time.sleep(POLL_SECONDS)

    try:
        returncode = job.proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        kill_process_group(job.proc)
        returncode = -9
    stdout_thread.join(timeout=2)
    stderr_thread.join(timeout=2)
    finish_job(job, returncode)


def job_public(job):
    with job.lock:
        status = job.status
        if (
            status == "running"
            and job.challenge_full
            and job.bank in ("bnp", "fortuneo")
        ):
            status = "mfa_required" if job.bank == "bnp" else "otp_required"
        payload = {
            "jobId": job.id,
            "status": status,
            "createdAt": job.created_at,
            "updatedAt": job.updated_at,
            "challenge": public_challenge(job.challenge_full, job.bank),
            "result": job.result,
            "error": job.error,
            "code": job.code,
            "details": job.details,
        }
        if job.bank == "bourso":
            payload.update(
                {
                    "qrCode": job.qr_code,
                    "mfaRequired": job.mfa_required,
                    "message": job.message,
                }
            )
        return payload


def prune_jobs_locked(now=None):
    current = time.time() if now is None else now
    expired = []
    for job_id, job in JOBS.items():
        with job.lock:
            if job.status == "running":
                continue
            finished_at = job.updated_at
        try:
            updated = calendar.timegm(
                time.strptime(finished_at, "%Y-%m-%dT%H:%M:%SZ")
            )
        except (TypeError, ValueError):
            updated = current
        if current - updated > JOB_TTL_SECONDS:
            expired.append(job_id)
    for job_id in expired:
        JOBS.pop(job_id, None)
    if len(JOBS) > MAX_RETAINED_JOBS:
        finished = []
        for job_id, job in JOBS.items():
            with job.lock:
                if job.status == "running":
                    continue
                finished.append((job.updated_at, job_id))
        finished.sort()
        for _, job_id in finished[: len(JOBS) - MAX_RETAINED_JOBS]:
            JOBS.pop(job_id, None)


def get_job(job_id):
    with JOBS_LOCK:
        prune_jobs_locked()
        job = JOBS.get(job_id)
    if not job:
        raise ApiError(404, "JOB_NOT_FOUND", "Tâche de synchronisation introuvable.")
    return job


def required_string(data, key, max_length, trim=True):
    value = data.get(key)
    if not isinstance(value, str):
        raise ApiError(400, "INVALID_REQUEST", f"Champ {key} invalide.")
    if trim:
        value = value.strip()
    if not value or len(value) > max_length:
        raise ApiError(400, "INVALID_REQUEST", f"Champ {key} invalide.")
    return value


def optional_int(data, key, minimum, maximum, fallback):
    value = data.get(key)
    if value is None:
        return fallback
    if isinstance(value, bool) or not isinstance(value, int):
        raise ApiError(400, "INVALID_REQUEST", f"Champ {key} invalide.")
    if value < minimum or value > maximum:
        raise ApiError(400, "INVALID_REQUEST", f"Champ {key} invalide.")
    return value


def optional_since(data):
    value = data.get("since")
    if value is None or value == "":
        return None
    if not isinstance(value, str) or not SINCE_RE.match(value):
        raise ApiError(400, "INVALID_SINCE", "La date de début doit être au format YYYY-MM-DD.")
    return value


def create_bnp_job(data):
    config = BANKS["bnp"]
    customer_id = required_string(data, "customerId", 10)
    if not CUSTOMER_ID_RE.match(customer_id):
        raise ApiError(400, "INVALID_CUSTOMER_ID", "Numéro client BNP invalide.")
    password = required_string(data, "password", 6, trim=False)
    if not BNP_PASSWORD_RE.match(password):
        raise ApiError(400, "INVALID_PASSWORD", "Code secret BNP invalide.")
    since = optional_since(data)
    mfa_timeout = optional_int(
        data,
        "mfaTimeoutSeconds",
        1,
        900,
        positive_int_env("BNP_MFA_TIMEOUT_SECONDS", config["mfa_timeout_seconds"]),
    )
    timeout_ms = optional_int(
        data,
        "timeoutMs",
        1000,
        1800000,
        positive_int_env("BNP_TIMEOUT_MS", config["timeout_ms"]),
    )
    cli_path = config["cli_path"]
    args = [
        cli_path,
        "export",
        "--password-stdin",
        "--mfa-dir",
        "PLACEHOLDER",
        "--mfa-timeout",
        str(mfa_timeout),
    ]
    if since:
        args.extend(["--since", since])
    return {
        "args": args,
        "env": {"BNP_CUSTOMER_ID": customer_id},
        "stdin": f"{password}\n",
        "secrets": [password, customer_id],
        "timeout_ms": timeout_ms,
        "max_output_bytes": positive_int_env(
            "SIDECAR_MAX_OUTPUT_BYTES", 10 * 1024 * 1024
        ),
    }


def create_fortuneo_job(data):
    config = BANKS["fortuneo"]
    login = required_string(data, "login", 120)
    password = required_string(data, "password", 200, trim=False)
    since = optional_since(data)
    otp_timeout = optional_int(
        data,
        "otpTimeoutSeconds",
        1,
        900,
        positive_int_env(
            "FORTUNEO_OTP_TIMEOUT_SECONDS", config["mfa_timeout_seconds"]
        ),
    )
    timeout_ms = optional_int(
        data,
        "timeoutMs",
        1000,
        1800000,
        positive_int_env("FORTUNEO_TIMEOUT_MS", config["timeout_ms"]),
    )
    args = [
        config["cli_path"],
        "export",
        "--password-stdin",
        "--no-interactive",
        "--otp-broker-dir",
        "PLACEHOLDER",
        "--otp-timeout",
        str(otp_timeout),
    ]
    if since:
        args.extend(["--since", since])
    return {
        "args": args,
        "env": {"FORTUNEO_LOGIN": login},
        "stdin": f"{password}\n",
        "secrets": [password, login],
        "timeout_ms": timeout_ms,
        "max_output_bytes": positive_int_env(
            "SIDECAR_MAX_OUTPUT_BYTES", 10 * 1024 * 1024
        ),
    }


def create_bourso_job(data):
    config = BANKS["bourso"]
    action = required_string(data, "action", 32)
    if action not in ("accounts", "summary", "transactions"):
        raise ApiError(400, "INVALID_ACTION", "Commande BoursoBank invalide.")
    customer_id = required_string(data, "customerId", 128)
    password = required_string(data, "password", 512, trim=False)
    timeout_ms = optional_int(
        data,
        "timeoutMs",
        1000,
        1800000,
        positive_int_env("BOURSO_TIMEOUT_MS", config["timeout_ms"]),
    )
    args = [config["cli_path"], action]
    if action in ("summary", "transactions"):
        account_id = required_string(data, "accountId", 128)
        if account_id.startswith("-") or not ACCOUNT_ID_RE.match(account_id):
            raise ApiError(400, "INVALID_ACCOUNT_ID", "Compte BoursoBank invalide.")
        args.extend(["--account", account_id])
    if action == "transactions":
        pages = optional_int(data, "pages", 1, 50, 10)
        args.extend(["--pages", str(pages), "--format", "csv"])
    max_output_bytes = positive_int_env(
        "BOURSO_MAX_OUTPUT_BYTES", config["max_output_bytes"]
    )
    return {
        "args": args,
        "env": {},
        "stdin": None,
        "secrets": [password, customer_id],
        "settings": {"clientId": customer_id, "password": password},
        "timeout_ms": timeout_ms,
        "max_output_bytes": min(max_output_bytes, 20 * 1024 * 1024),
    }


def start_job(data):
    if BANK == "bnp":
        spec = create_bnp_job(data)
    elif BANK == "fortuneo":
        spec = create_fortuneo_job(data)
    elif BANK == "bourso":
        spec = create_bourso_job(data)
    else:
        raise ApiError(500, "SIDECAR_BANK_INVALID", "Sidecar mal configuré.")

    with JOBS_LOCK:
        prune_jobs_locked()
        active = 0
        for job in JOBS.values():
            with job.lock:
                if job.status == "running":
                    active += 1
        if active >= MAX_CONCURRENT_JOBS:
            raise ApiError(
                429,
                "TOO_MANY_JOBS",
                "Trop de synchronisations simultanées sur ce sidecar.",
            )
        try:
            root_dir = tempfile.mkdtemp(prefix=f"mage-{BANK}-")
            os.chmod(root_dir, 0o700)
        except OSError:
            raise ApiError(
                500,
                "SIDECAR_INTERNAL_ERROR",
                "Impossible de créer le répertoire privé de la tâche.",
            )
        work_dir = Path(root_dir) / "work"
        args = list(spec["args"])
        if BANK == "bnp":
            index = args.index("--mfa-dir")
            args[index + 1] = str(work_dir)
        elif BANK == "fortuneo":
            index = args.index("--otp-broker-dir")
            args[index + 1] = str(work_dir)
        env = spec["env"]
        if BANK == "bourso" and spec.get("settings"):
            bourso_dir = Path(root_dir) / ".bourso"
            try:
                bourso_dir.mkdir(parents=True, mode=0o700)
                os.chmod(bourso_dir, 0o700)
                write_private_json(
                    bourso_dir, "settings.json", spec["settings"]
                )
            except OSError:
                shutil.rmtree(root_dir, ignore_errors=True)
                raise ApiError(
                    500,
                    "SIDECAR_INTERNAL_ERROR",
                    "Impossible de préparer le répertoire privé de la tâche.",
                )
        job = Job(
            BANK,
            BANKS[BANK],
            root_dir,
            data,
            spec["secrets"],
            args,
            env,
            spec["stdin"],
            spec["timeout_ms"],
            spec["max_output_bytes"],
        )
        JOBS[job.id] = job
    job.thread = threading.Thread(target=run_job, args=(job,), daemon=True)
    job.thread.start()
    return {"jobId": job.id, "status": "PENDING"}


def submit_job_input(job, data):
    if job.bank not in ("bnp", "fortuneo"):
        raise ApiError(405, "METHOD_NOT_ALLOWED", "Ce sidecar n'accepte pas de code.")
    with job.lock:
        if job.status != "running":
            raise ApiError(
                409,
                "JOB_NOT_RUNNING",
                "La synchronisation n'attend plus de validation.",
            )
        if job.bank == "bnp":
            raw = read_private_json(job.dir, "mfa-request.json")
            challenge = public_bnp_challenge(raw)
            missing_code = "MFA_NOT_REQUESTED"
            missing_message = "Aucune demande de validation BNP en attente."
            invalid_message = "Code de validation BNP invalide."
            schema = MFA_RESPONSE_SCHEMA
            response_file = "mfa-response.json"
        else:
            raw = read_private_json(job.dir, "otp-request.json")
            challenge = public_fortuneo_challenge(raw)
            missing_code = "OTP_NOT_REQUESTED"
            missing_message = "Aucune demande de code SMS Fortuneo en attente."
            invalid_message = "Code de validation Fortuneo invalide."
            schema = OTP_RESPONSE_SCHEMA
            response_file = "otp-response.json"
        if not challenge:
            raise ApiError(409, missing_code, missing_message)

        if data.get("cancel") is True:
            try:
                write_private_json(
                    job.dir,
                    response_file,
                    {"schema": schema, "id": challenge["id"], "cancel": True},
                )
            except (OSError, ValueError):
                raise ApiError(
                    500,
                    "SIDECAR_BROKER_ERROR",
                    "Impossible d'écrire la réponse de validation.",
                )
            job.cancelled = True
            job.cancel_requested_at = time.monotonic()
            job.updated_at = now_iso()
            return {"accepted": True, "cancelled": True, "jobId": job.id}

        if job.bank == "bnp" and isinstance(data.get("action"), int):
            action = data.get("action")
            if isinstance(action, bool) or action < 0 or action >= len(
                challenge["actions"]
            ):
                raise ApiError(
                    400, "INVALID_MFA_ACTION", "Action de validation BNP introuvable."
                )
            payload = {"schema": schema, "id": challenge["id"], "action": action}
        else:
            code = data.get("code")
            if not isinstance(code, str):
                code = ""
            code = code.strip()
            pattern = BNP_CODE_RE if job.bank == "bnp" else FORTUNEO_CODE_RE
            if not pattern.match(code):
                error_code = (
                    "INVALID_MFA_CODE" if job.bank == "bnp" else "INVALID_OTP_CODE"
                )
                raise ApiError(400, error_code, invalid_message)
            payload = {"schema": schema, "id": challenge["id"], "code": code}
            if code not in job.secrets:
                job.secrets.append(code)
        try:
            write_private_json(job.dir, response_file, payload)
        except (OSError, ValueError):
            raise ApiError(
                500,
                "SIDECAR_BROKER_ERROR",
                "Impossible d'écrire la réponse de validation.",
            )
        job.updated_at = now_iso()
        return {"accepted": True, "jobId": job.id}


def cancel_job(job):
    with job.lock:
        if job.status != "running":
            if job.bank == "bourso":
                return {"accepted": False, "cancelled": False}
            return {"cancelled": False, "status": job.status}
        job.cancelled = True
        job.cancel_requested_at = time.monotonic()
        job.updated_at = now_iso()
        if job.bank in ("bnp", "fortuneo"):
            if job.bank == "bnp":
                raw = read_private_json(job.dir, "mfa-request.json")
                challenge = public_bnp_challenge(raw)
                schema = MFA_RESPONSE_SCHEMA
                response_file = "mfa-response.json"
            else:
                raw = read_private_json(job.dir, "otp-request.json")
                challenge = public_fortuneo_challenge(raw)
                schema = OTP_RESPONSE_SCHEMA
                response_file = "otp-response.json"
            if challenge:
                try:
                    write_private_json(
                        job.dir,
                        response_file,
                        {"schema": schema, "id": challenge["id"], "cancel": True},
                    )
                except (OSError, ValueError):
                    pass
        if job.bank == "bourso":
            return {"accepted": True, "cancelled": True}
        return {"cancelled": True, "status": "running"}


def json_response(handler, status, payload):
    body = json.dumps(payload).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("X-Content-Type-Options", "nosniff")
    handler.end_headers()
    try:
        handler.wfile.write(body)
    except (BrokenPipeError, ConnectionResetError):
        pass


def error_response(handler, error):
    body = {"error": {"code": error.code, "message": error.message}}
    json_response(handler, error.status, body)


def check_auth(handler):
    header = handler.headers.get("Authorization", "")
    expected = f"Bearer {API_KEY}"
    if not API_KEY or not header or not hmac.compare_digest(header, expected):
        raise ApiError(401, "UNAUTHORIZED", "Clé API du sidecar invalide ou absente.")


def read_json_body(handler):
    raw_length = handler.headers.get("Content-Length")
    try:
        length = int(raw_length) if raw_length else 0
    except ValueError:
        raise ApiError(400, "INVALID_REQUEST", "Longueur de requête invalide.")
    if length < 0:
        raise ApiError(400, "INVALID_REQUEST", "Longueur de requête invalide.")
    if length > MAX_BODY_BYTES:
        raise ApiError(413, "PAYLOAD_TOO_LARGE", "Corps de requête trop volumineux.")
    raw = handler.rfile.read(length) if length else b""
    if not raw:
        return {}
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise ApiError(400, "INVALID_REQUEST", "Corps JSON invalide.")
    if not isinstance(data, dict):
        raise ApiError(400, "INVALID_REQUEST", "Corps JSON invalide.")
    return data


class Handler(BaseHTTPRequestHandler):
    server_version = "mage-sidecar"
    sys_version = ""

    def log_message(self, format, *args):
        return

    def _send(self, status, payload):
        json_response(self, status, payload)

    def _error(self, error):
        error_response(self, error)

    def _path_parts(self):
        path = self.path.split("?", 1)[0]
        parts = [part for part in path.split("/") if part]
        return parts

    def do_GET(self):
        try:
            parts = self._path_parts()
            if parts == ["health"]:
                cli_path = BANKS.get(BANK, {}).get("cli_path")
                available = bool(
                    cli_path
                    and os.path.isfile(cli_path)
                    and os.access(cli_path, os.X_OK)
                )
                payload = {"ok": available, "bank": BANK, "cliAvailable": available}
                self._send(200 if available else 503, payload)
                return
            check_auth(self)
            if len(parts) == 3 and parts[0] == "v1" and parts[1] == "jobs":
                job = get_job(parts[2])
                self._send(200, job_public(job))
                return
            raise ApiError(404, "NOT_FOUND", "Route inconnue.")
        except ApiError as error:
            self._error(error)
        except Exception:
            self._error(
                ApiError(500, "SIDECAR_INTERNAL_ERROR", "Erreur interne du sidecar.")
            )

    def do_POST(self):
        try:
            parts = self._path_parts()
            check_auth(self)
            if parts == ["v1", "jobs"]:
                data = read_json_body(self)
                self._send(202, start_job(data))
                return
            if (
                len(parts) == 4
                and parts[0] == "v1"
                and parts[1] == "jobs"
                and parts[3] == "input"
            ):
                job = get_job(parts[2])
                data = read_json_body(self)
                self._send(200, submit_job_input(job, data))
                return
            raise ApiError(404, "NOT_FOUND", "Route inconnue.")
        except ApiError as error:
            self._error(error)
        except Exception:
            self._error(
                ApiError(500, "SIDECAR_INTERNAL_ERROR", "Erreur interne du sidecar.")
            )

    def do_DELETE(self):
        try:
            parts = self._path_parts()
            check_auth(self)
            if len(parts) == 3 and parts[0] == "v1" and parts[1] == "jobs":
                job = get_job(parts[2])
                self._send(200, cancel_job(job))
                return
            raise ApiError(404, "NOT_FOUND", "Route inconnue.")
        except ApiError as error:
            self._error(error)
        except Exception:
            self._error(
                ApiError(500, "SIDECAR_INTERNAL_ERROR", "Erreur interne du sidecar.")
            )


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def stop_all_jobs():
    with JOBS_LOCK:
        jobs = list(JOBS.values())
    for job in jobs:
        with job.lock:
            if job.status == "running":
                job.cancelled = True
                job.cancel_requested_at = time.monotonic() - KILL_GRACE_SECONDS
                kill_process_group(job.proc)


def main():
    global BANK, API_KEY
    if BANK not in BANKS:
        print(
            "SIDECAR_BANK doit valoir bnp, fortuneo ou bourso.",
            file=sys.stderr,
        )
        sys.exit(2)
    if len(API_KEY) < 32:
        print(
            "SIDECAR_API_KEY doit contenir au moins 32 caractères.",
            file=sys.stderr,
        )
        sys.exit(2)
    server = Server((HOST, PORT), Handler)

    def shutdown(signum, frame):
        stop_all_jobs()
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGINT, shutdown)
    bound_port = server.server_address[1]
    print(
        f"sidecar {BANK} en écoute sur {HOST}:{bound_port}",
        file=sys.stderr,
        flush=True,
    )
    try:
        server.serve_forever(poll_interval=0.2)
    finally:
        server.server_close()
        stop_all_jobs()


if __name__ == "__main__":
    main()
