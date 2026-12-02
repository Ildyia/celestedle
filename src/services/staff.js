const crypto = require("crypto");
const bcrypt = require("bcrypt");
const config = require("../config");
const staffRepo = require("../repositories/staff");
const playersRepo = require("../repositories/players");
const settingsRepo = require("../repositories/settings");
const { HttpError } = require("../utils/http-error");
const { nowIso, parisDayStartIso } = require("../utils/dates");

// Rôles :
// - owner : toutes les permissions, gère l'équipe, sans limite (un seul)
// - administrator : modifications limitées par jour, ne gère pas l'équipe
const STAFF_ROLES = ["owner", "administrator"];
const DAILY_LIMIT_KEY = "admin_daily_action_limit";
const DEFAULT_DAILY_LIMIT = 20;

function isStaff(player) {
  return STAFF_ROLES.includes(player?.role);
}

// Accès aux jeux en test (Connections), réglé depuis l'admin : équipe
// seulement, playtest (playtesters et équipe), ouvert à tous, ou retiré
// (« closed » : personne, l'équipe non plus ; les données sont gardées)
const GAME_ACCESS = ["staff", "playtest", "public", "closed"];
// standard : accès sans réglage ni variable d'environnement
const ACCESS_SETTINGS = {
  connections: { key: "connections_access", fallback: () => config.connectionsAccess, standard: "public" },
  // C-Side de Connections : en plus de l'accès à Connections
  cside: { key: "connections_cside_access", fallback: () => config.connectionsCsideAccess, standard: "playtest" },
  // Daily Challenge : jeu à part, en test d'abord
  challenge: { key: "challenge_access", fallback: () => config.challengeAccess, standard: "playtest" }
};
// Premier jour où le Daily Challenge est ouvert à tous : à partir de là, il
// compte dans Perfectionist et Bad day (les tampons d'avant restent acquis)
const CHALLENGE_PUBLIC_SINCE_KEY = "challenge_public_since";

function accessSetting(game) {
  const setting = ACCESS_SETTINGS[game];
  if (!setting) throw new HttpError(400, `Unknown game "${game}".`);
  return setting;
}

// Sans réglage enregistré : variable d'environnement (CONNECTIONS_ACCESS),
// sinon l'accès standard du jeu
function defaultAccess(game) {
  const setting = accessSetting(game);
  const value = setting.fallback();
  return GAME_ACCESS.includes(value) ? value : setting.standard;
}

function gameAccess(game) {
  const value = settingsRepo.get(accessSetting(game).key, defaultAccess(game));
  return GAME_ACCESS.includes(value) ? value : defaultAccess(game);
}

function setGameAccess(game, access) {
  if (!GAME_ACCESS.includes(access)) {
    throw new HttpError(400, `access must be one of ${GAME_ACCESS.join(", ")}.`);
  }
  settingsRepo.set(accessSetting(game).key, access);
  if (game === "challenge" && access === "public" && !settingsRepo.get(CHALLENGE_PUBLIC_SINCE_KEY, null)) {
    settingsRepo.set(CHALLENGE_PUBLIC_SINCE_KEY, require("../utils/dates").todayParis());
  }
  return access;
}

// null : pas encore ouvert à tous (ou ouvert sans réglage, par la variable
// d'environnement : alors depuis toujours)
function challengePublicSince() {
  if (gameAccess("challenge") !== "public") return null;
  return settingsRepo.get(CHALLENGE_PUBLIC_SINCE_KEY, null) ?? "0000-01-01";
}

// Sans profil, on ne joue qu'en accès ouvert à tous
function canPlay(game, player) {
  const access = gameAccess(game);
  if (access === "closed") return false;
  if (access === "public" || isStaff(player)) return true;
  return access === "playtest" && player?.isPlaytester === true;
}

const connectionsAccess = () => gameAccess("connections");
const setConnectionsAccess = (access) => setGameAccess("connections", access);
const canPlaytest = (player) => canPlay("connections", player);
const csideAccess = () => gameAccess("cside");
const setCsideAccess = (access) => setGameAccess("cside", access);
const canPlayCside = (player) => canPlay("connections", player) && canPlay("cside", player);
// Grilles d'entraînement de Connections : playtesters et équipe admin
const canPractice = (player) => isStaff(player) || player?.isPlaytester === true;

// Enregistré au journal par la route (modification comptée dans le quota)
function setPlaytester(playerId, enabled) {
  const target = playersRepo.findById(String(playerId ?? "").trim());
  if (!target) throw new HttpError(404, "No profile with this player ID.");
  playersRepo.setPlaytester(target.id, Boolean(enabled));
  return playersRepo.findById(target.id);
}

function dailyLimit() {
  return settingsRepo.getNumber(DAILY_LIMIT_KEY, DEFAULT_DAILY_LIMIT);
}

function setDailyLimit(limit) {
  if (!Number.isInteger(limit) || limit < 0 || limit > 1000) {
    throw new HttpError(400, "The daily limit must be an integer between 0 and 1000.");
  }
  settingsRepo.set(DAILY_LIMIT_KEY, limit);
}

// Modifications restantes aujourd'hui (null = pas de limite)
function quota(player) {
  const used = staffRepo.countActionsSince(player.id, parisDayStartIso());
  if (player.role === "owner") return { limit: null, used, remaining: null };
  const limit = dailyLimit();
  return { limit, used, remaining: Math.max(0, limit - used) };
}

function assertCanModify(player) {
  const { remaining, limit } = quota(player);
  if (remaining === 0) {
    throw new HttpError(429, `Daily limit reached (${limit} changes). It resets at midnight, Paris time.`);
  }
}

function recordAction(player, action, target) {
  staffRepo.logAction(player.id, action, target, nowIso());
}

function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest();
}

// ADMIN_PASSWORD_HASH (bcrypt) est prioritaire ; ADMIN_PASSWORD en clair
// reste accepté, comparé en temps constant.
async function checkPassword(password) {
  if (typeof password !== "string" || !password) return false;
  if (config.adminPasswordHash) return bcrypt.compare(password, config.adminPasswordHash);
  if (config.adminPassword) {
    return crypto.timingSafeEqual(sha256(password), sha256(config.adminPassword));
  }
  return false;
}

function ownerExists() {
  return staffRepo.ownerId() !== null;
}

// Le mot de passe admin ne sert plus qu'à désigner le premier propriétaire,
// tant qu'il n'y en a pas
async function claimOwnership(player, password) {
  if (ownerExists()) throw new HttpError(409, "This site already has an owner.");
  if (!config.adminPasswordHash && !config.adminPassword) {
    throw new HttpError(503, "No admin password is configured on this server.");
  }
  if (!(await checkPassword(password))) throw new HttpError(401, "Wrong password.");
  staffRepo.setRole(player.id, "owner");
  recordAction(player, "claim_owner", player.id);
  return playersRepo.findById(player.id);
}

function grantAdministrator(owner, playerId) {
  const target = playersRepo.findById(String(playerId ?? "").trim());
  if (!target) throw new HttpError(404, "No profile with this player ID.");
  if (target.role === "owner") throw new HttpError(409, "The owner already has every permission.");
  staffRepo.setRole(target.id, "administrator");
  recordAction(owner, "grant_admin", target.id);
  return playersRepo.findById(target.id);
}

function revokeAdministrator(owner, playerId) {
  const target = playersRepo.findById(playerId);
  if (!target || target.role !== "administrator") {
    throw new HttpError(404, "This profile is not an administrator.");
  }
  staffRepo.setRole(target.id, "player");
  recordAction(owner, "revoke_admin", target.id);
  return playersRepo.findById(target.id);
}

function team() {
  return staffRepo.listStaff(parisDayStartIso());
}

module.exports = {
  DEFAULT_DAILY_LIMIT,
  isStaff,
  canPlaytest,
  csideAccess,
  setCsideAccess,
  canPlayCside,
  canPractice,
  challengePublicSince,
  canPlay,
  gameAccess,
  setGameAccess,
  connectionsAccess,
  setConnectionsAccess,
  setPlaytester,
  dailyLimit,
  setDailyLimit,
  quota,
  assertCanModify,
  recordAction,
  ownerExists,
  claimOwnership,
  grantAdministrator,
  revokeAdministrator,
  team,
  recentActions: staffRepo.recentActions
};
