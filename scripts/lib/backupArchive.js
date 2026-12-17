// Sauvegarde SQLite cohérente, chiffrée et vérifiable pour les releases.
//
// Format d'archive `.magebak` (version 1) :
//   MAGIC "MAGEBKP1" (8 octets)
//   version (1 octet)
//   sel scrypt (16 octets)
//   IV AES-GCM (12 octets)
//   longueur du manifeste (4 octets, big-endian)
//   manifeste JSON (UTF-8)
//   tag GCM (16 octets)
//   texte chiffré AES-256-GCM (base SQLite compressée en gzip)
//
// Le manifeste et tout l'en-tête servent de données authentifiées (AAD).
// La clé dérive par scrypt d'une phrase secrète ou d'un fichier de clé.
// Le contenu de la clé n'est jamais écrit dans l'archive ni dans un message.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import Database from "better-sqlite3";

export const ARCHIVE_MAGIC = Buffer.from("MAGEBKP1", "ascii");
export const ARCHIVE_FORMAT_VERSION = 1;
export const ARCHIVE_EXTENSION = ".magebak";

const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const MANIFEST_LENGTH_BYTES = 4;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const HEADER_PREFIX_LENGTH =
  ARCHIVE_MAGIC.length + 1 + SALT_LENGTH + IV_LENGTH + MANIFEST_LENGTH_BYTES;
const SCRYPT_OPTIONS = {
  N: 16384,
  r: 8,
  p: 1,
  maxmem: 64 * 1024 * 1024,
};
const REQUIRED_TABLES = ["user_settings", "user_credentials"];

const encodeUInt32BE = (value) => {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value, 0);
  return buffer;
};

const deriveKey = (keyMaterial, salt) =>
  crypto.scryptSync(keyMaterial, salt, 32, SCRYPT_OPTIONS);

const normalizeKeyMaterial = (value, sourceLabel) => {
  let buffer;
  if (Buffer.isBuffer(value)) {
    buffer = value;
  } else if (typeof value === "string") {
    if (!value.trim()) {
      throw new Error(`Clé de sauvegarde vide (${sourceLabel}).`);
    }
    buffer = Buffer.from(value, "utf8");
  } else {
    throw new Error(`Clé de sauvegarde invalide (${sourceLabel}).`);
  }
  if (buffer.length === 0) {
    throw new Error(`Clé de sauvegarde vide (${sourceLabel}).`);
  }
  return buffer;
};

/**
 * Retourne la matière de clé sous forme de Buffer.
 * Ordre : option `key`, variable `MAGE_BACKUP_KEY`, fichier `MAGE_BACKUP_KEY_FILE`.
 * Un fichier de exactement 32 octets est utilisé tel quel. Un fichier hexadécimal
 * de 64 caractères est décodé en 32 octets. Sinon le contenu est une phrase.
 */
export const resolveBackupKeyMaterial = ({ key, env = process.env } = {}) => {
  if (key !== undefined && key !== null) {
    return normalizeKeyMaterial(key, "option key");
  }
  const phrase = String(env.MAGE_BACKUP_KEY || "").trim();
  if (phrase) {
    return Buffer.from(phrase, "utf8");
  }
  const keyFile = String(env.MAGE_BACKUP_KEY_FILE || "").trim();
  if (keyFile) {
    let raw;
    try {
      raw = fs.readFileSync(path.resolve(keyFile));
    } catch (error) {
      throw new Error(
        `Impossible de lire la clé de sauvegarde (${path.resolve(keyFile)}) : ${error.message}`,
      );
    }
    if (raw.length === 0) {
      throw new Error("Le fichier de clé de sauvegarde est vide.");
    }
    if (raw.length === 32) {
      return Buffer.from(raw);
    }
    const text = raw.toString("utf8").trim();
    if (!text) {
      throw new Error("Le fichier de clé de sauvegarde ne contient pas de texte exploitable.");
    }
    if (/^[0-9a-fA-F]{64}$/.test(text)) {
      return Buffer.from(text, "hex");
    }
    return Buffer.from(text, "utf8");
  }
  throw new Error(
    "Clé de sauvegarde manquante : définissez MAGE_BACKUP_KEY ou MAGE_BACKUP_KEY_FILE.",
  );
};

export const readAppVersion = () => {
  try {
    const packageUrl = new URL("../../package.json", import.meta.url);
    const parsed = JSON.parse(fs.readFileSync(packageUrl, "utf8"));
    return typeof parsed.version === "string" && parsed.version
      ? parsed.version
      : "unknown";
  } catch {
    return "unknown";
  }
};

const removeSidecars = (basePath) => {
  for (const suffix of ["-wal", "-shm"]) {
    fs.rmSync(`${basePath}${suffix}`, { force: true });
  }
};

const hardenFile = (filepath, mode = 0o600) => {
  try {
    fs.chmodSync(filepath, mode);
  } catch {
    // Le durcissement des permissions est best-effort selon le système.
  }
};

const validateDatabaseFile = (filepath) => {
  if (!fs.existsSync(filepath)) {
    throw new Error(`Base de données introuvable : ${filepath}`);
  }
  let db;
  try {
    db = new Database(filepath, { readonly: true, fileMustExist: true });
    const integrity = db.pragma("integrity_check", { simple: true });
    if (integrity !== "ok") {
      throw new Error(`Contrôle d'intégrité SQLite échoué : ${integrity}`);
    }
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => row.name),
    );
    const missing = REQUIRED_TABLES.filter((table) => !tables.has(table));
    if (missing.length > 0) {
      throw new Error(
        `La base ne ressemble pas à une base MAGE (tables manquantes : ${missing.join(", ")}).`,
      );
    }
    return ["ok", Array.from(tables)];
  } finally {
    db?.close();
  }
};

const buildHeader = ({ salt, iv, manifest }) => {
  const manifestBuffer = Buffer.from(JSON.stringify(manifest), "utf8");
  if (manifestBuffer.length === 0 || manifestBuffer.length > MAX_MANIFEST_BYTES) {
    throw new Error("Manifeste de sauvegarde invalide.");
  }
  return {
    manifestBuffer,
    aad: Buffer.concat([
      ARCHIVE_MAGIC,
      Buffer.from([ARCHIVE_FORMAT_VERSION]),
      salt,
      iv,
      encodeUInt32BE(manifestBuffer.length),
      manifestBuffer,
    ]),
  };
};

const parseArchive = (archive) => {
  if (!Buffer.isBuffer(archive) || archive.length < HEADER_PREFIX_LENGTH + TAG_LENGTH) {
    throw new Error("Archive de sauvegarde tronquée ou invalide.");
  }
  if (!archive.subarray(0, ARCHIVE_MAGIC.length).equals(ARCHIVE_MAGIC)) {
    throw new Error("Format d'archive de sauvegarde non reconnu.");
  }
  let offset = ARCHIVE_MAGIC.length;
  const version = archive[offset];
  offset += 1;
  if (version !== ARCHIVE_FORMAT_VERSION) {
    throw new Error(`Version d'archive de sauvegarde non prise en charge : ${version}.`);
  }
  const salt = archive.subarray(offset, offset + SALT_LENGTH);
  offset += SALT_LENGTH;
  const iv = archive.subarray(offset, offset + IV_LENGTH);
  offset += IV_LENGTH;
  const manifestLength = archive.readUInt32BE(offset);
  offset += MANIFEST_LENGTH_BYTES;
  if (manifestLength === 0 || manifestLength > MAX_MANIFEST_BYTES) {
    throw new Error("Longueur de manifeste invalide.");
  }
  if (archive.length < offset + manifestLength + TAG_LENGTH) {
    throw new Error("Archive de sauvegarde tronquée.");
  }
  const manifestBuffer = archive.subarray(offset, offset + manifestLength);
  offset += manifestLength;
  const aad = archive.subarray(0, offset);
  const tag = archive.subarray(offset, offset + TAG_LENGTH);
  offset += TAG_LENGTH;
  const ciphertext = archive.subarray(offset);

  let manifest;
  try {
    manifest = JSON.parse(manifestBuffer.toString("utf8"));
  } catch {
    throw new Error("Manifeste de sauvegarde illisible.");
  }
  if (
    !manifest ||
    manifest.format !== "mage-backup" ||
    manifest.formatVersion !== ARCHIVE_FORMAT_VERSION ||
    !manifest.database ||
    typeof manifest.database.sha256 !== "string"
  ) {
    throw new Error("Manifeste de sauvegarde invalide.");
  }
  if (!Number.isInteger(manifest.database.size) || manifest.database.size < 0) {
    throw new Error("Taille de base invalide dans le manifeste.");
  }
  return { version, salt, iv, manifest, manifestBuffer, aad, tag, ciphertext };
};

/**
 * Crée une sauvegarde SQLite cohérente et l'écrit dans une archive chiffrée.
 * Refuse d'écraser un fichier existant sauf si `overwrite` vaut true.
 */
export const createEncryptedBackup = async ({
  dbPath,
  outputPath,
  key,
  env = process.env,
  appVersion = readAppVersion(),
  overwrite = false,
  createdAt = new Date().toISOString(),
} = {}) => {
  const keyMaterial = resolveBackupKeyMaterial({ key, env });
  if (!dbPath || typeof dbPath !== "string") {
    throw new Error("Chemin de base de données manquant.");
  }
  if (!outputPath || typeof outputPath !== "string") {
    throw new Error("Chemin d'archive de sortie manquant.");
  }
  const resolvedDbPath = path.resolve(dbPath);
  const resolvedOutputPath = path.resolve(outputPath);
  if (!fs.existsSync(resolvedDbPath)) {
    throw new Error(`Base de données introuvable : ${resolvedDbPath}`);
  }
  if (!overwrite && fs.existsSync(resolvedOutputPath)) {
    throw new Error(
      `L'archive existe déjà : ${resolvedOutputPath} (utilisez --force pour l'écraser).`,
    );
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mage-archive-"));
  const snapshotPath = path.join(tempDir, "snapshot.db");
  try {
    const source = new Database(resolvedDbPath, { fileMustExist: true });
    try {
      try {
        source.pragma("wal_checkpoint(TRUNCATE)");
      } catch {
        // Une base sans WAL ou en lecture seule reste sauvegardable.
      }
      await source.backup(snapshotPath);
    } finally {
      source.close();
    }
    removeSidecars(snapshotPath);
    validateDatabaseFile(snapshotPath);
    const databaseBytes = fs.readFileSync(snapshotPath);
    const compressed = zlib.gzipSync(databaseBytes);
    const sha256 = crypto.createHash("sha256").update(databaseBytes).digest("hex");
    const manifest = {
      format: "mage-backup",
      formatVersion: ARCHIVE_FORMAT_VERSION,
      createdAt,
      appVersion: String(appVersion || "unknown"),
      compression: "gzip",
      database: {
        filename: path.basename(resolvedDbPath),
        size: databaseBytes.length,
        sha256,
      },
    };

    const salt = crypto.randomBytes(SALT_LENGTH);
    const iv = crypto.randomBytes(IV_LENGTH);
    const { aad } = buildHeader({ salt, iv, manifest });
    const derivedKey = deriveKey(keyMaterial, salt);
    const cipher = crypto.createCipheriv("aes-256-gcm", derivedKey, iv);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
    const tag = cipher.getAuthTag();
    const archive = Buffer.concat([aad, tag, ciphertext]);

    fs.mkdirSync(path.dirname(resolvedOutputPath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(resolvedOutputPath, archive, {
      mode: 0o600,
      flag: overwrite ? "w" : "wx",
    });
    hardenFile(resolvedOutputPath, 0o600);
    return {
      outputPath: resolvedOutputPath,
      manifest,
      sizeBytes: archive.length,
    };
  } catch (error) {
    if (
      error &&
      (error.code === "EEXIST" ||
        String(error.message || "").includes("UNIQUE constraint"))
    ) {
      throw new Error(
        `L'archive existe déjà : ${resolvedOutputPath} (utilisez --force pour l'écraser).`,
      );
    }
    throw error;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
};

const decryptArchiveBuffer = (archive, { key, env = process.env } = {}) => {
  const parsed = parseArchive(archive);
  const keyMaterial = resolveBackupKeyMaterial({ key, env });
  const derivedKey = deriveKey(keyMaterial, parsed.salt);
  let compressed;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", derivedKey, parsed.iv);
    decipher.setAAD(parsed.aad);
    decipher.setAuthTag(parsed.tag);
    compressed = Buffer.concat([
      decipher.update(parsed.ciphertext),
      decipher.final(),
    ]);
  } catch {
    throw new Error(
      "Impossible de déchiffrer l'archive : clé incorrecte ou archive altérée.",
    );
  }
  let databaseBytes;
  try {
    databaseBytes = zlib.gunzipSync(compressed);
  } catch {
    throw new Error("Contenu de sauvegarde corrompu.");
  }
  if (databaseBytes.length !== parsed.manifest.database.size) {
    throw new Error("La taille de la base restaurée ne correspond pas au manifeste.");
  }
  const sha256 = crypto.createHash("sha256").update(databaseBytes).digest("hex");
  if (sha256 !== parsed.manifest.database.sha256) {
    throw new Error("L'empreinte SHA-256 de la base ne correspond pas au manifeste.");
  }
  return { manifest: parsed.manifest, databaseBytes };
};

export const decryptBackupArchive = ({
  archivePath,
  buffer,
  key,
  env = process.env,
} = {}) => {
  const archive = buffer || (archivePath ? fs.readFileSync(archivePath) : null);
  if (!archive) {
    throw new Error("Archive de sauvegarde introuvable.");
  }
  return decryptArchiveBuffer(archive, { key, env });
};

const writeValidatedTempDatabase = (databaseBytes) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mage-verify-"));
  const tempDbPath = path.join(tempDir, "verify.db");
  try {
    fs.writeFileSync(tempDbPath, databaseBytes, { mode: 0o600 });
    const [integrityCheck, tables] = validateDatabaseFile(tempDbPath);
    return { tempDir, tempDbPath, integrityCheck, tables };
  } catch (error) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    throw error;
  }
};

/**
 * Déchiffre et vérifie une archive : tag GCM, décompression, sha256, puis
 * `PRAGMA integrity_check` et présence des tables MAGE sur une copie temporaire.
 */
export const verifyEncryptedBackup = ({
  archivePath,
  buffer,
  key,
  env = process.env,
} = {}) => {
  const { manifest, databaseBytes } = decryptBackupArchive({
    archivePath,
    buffer,
    key,
    env,
  });
  const { tempDir, integrityCheck, tables } = writeValidatedTempDatabase(databaseBytes);
  fs.rmSync(tempDir, { recursive: true, force: true });
  return {
    manifest,
    integrityCheck,
    tables,
    sizeBytes: databaseBytes.length,
  };
};

/**
 * Restaure une archive chiffrée dans `dbPath` après vérification complète.
 * Refuse de continuer si des fichiers -wal/-shm existent sans `force`.
 * Crée une sauvegarde de sécurité de la base actuelle avant remplacement.
 */
export const restoreEncryptedBackup = async ({
  archivePath,
  dbPath,
  backupDir,
  key,
  env = process.env,
  force = false,
} = {}) => {
  if (!archivePath || typeof archivePath !== "string") {
    throw new Error("Chemin d'archive manquant.");
  }
  if (!dbPath || typeof dbPath !== "string") {
    throw new Error("Chemin de base de données cible manquant.");
  }
  const resolvedDbPath = path.resolve(dbPath);
  const resolvedBackupDir = path.resolve(
    backupDir || env.BACKUP_DIR || path.join(process.cwd(), "backups"),
  );
  const { manifest, databaseBytes } = decryptBackupArchive({
    archivePath,
    key,
    env,
  });

  if (!force && (fs.existsSync(`${resolvedDbPath}-wal`) || fs.existsSync(`${resolvedDbPath}-shm`))) {
    throw new Error(
      "Des fichiers -wal/-shm indiquent que le serveur utilise encore la base. " +
        "Arrêtez le serveur, puis relancez. Utilisez --force uniquement si vous " +
        "êtes certain que personne n'écrit dans la base.",
    );
  }

  const { tempDir, tempDbPath, integrityCheck } =
    writeValidatedTempDatabase(databaseBytes);
  try {
    fs.mkdirSync(path.dirname(resolvedDbPath), { recursive: true });
    fs.mkdirSync(resolvedBackupDir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(resolvedBackupDir, 0o700);
    } catch {}

    let safetyBackup = null;
    if (fs.existsSync(resolvedDbPath)) {
      const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
      safetyBackup = path.join(
        resolvedBackupDir,
        `mage-before-restore-${timestamp}.db`,
      );
      const current = new Database(resolvedDbPath, { fileMustExist: true });
      try {
        try {
          current.pragma("wal_checkpoint(TRUNCATE)");
        } catch {}
        await current.backup(safetyBackup);
      } finally {
        current.close();
      }
      removeSidecars(safetyBackup);
      hardenFile(safetyBackup, 0o600);
    }

    const tempTarget = `${resolvedDbPath}.restore-${process.pid}.tmp`;
    fs.rmSync(tempTarget, { force: true });
    try {
      fs.copyFileSync(tempDbPath, tempTarget);
      hardenFile(tempTarget, 0o600);
      validateDatabaseFile(tempTarget);
      removeSidecars(tempTarget);
      removeSidecars(resolvedDbPath);
      fs.renameSync(tempTarget, resolvedDbPath);
      hardenFile(resolvedDbPath, 0o600);
      removeSidecars(resolvedDbPath);
      validateDatabaseFile(resolvedDbPath);
    } catch (error) {
      fs.rmSync(tempTarget, { force: true });
      if (safetyBackup) {
        console.error(
          `⚠️ Restauration interrompue. Sauvegarde de sécurité : ${safetyBackup}`,
        );
      }
      throw error;
    }

    return {
      dbPath: resolvedDbPath,
      manifest,
      safetyBackup,
      sizeBytes: databaseBytes.length,
      integrityCheck,
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
};
