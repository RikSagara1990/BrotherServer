function _typeof(o) {
  "@babel/helpers - typeof";

  return _typeof = "function" == typeof Symbol && "symbol" == typeof Symbol.iterator ? function (o) {
    return typeof o;
  } : function (o) {
    return o && "function" == typeof Symbol && o.constructor === Symbol && o !== Symbol.prototype ? "symbol" : typeof o;
  }, _typeof(o);
}

var MSG_TBLS_DATA = "TBLS_DATA";
var TYPE_STRT = "TYPE_";
var TYPE_END = "_ENDTYPE\n";
function unpackAllTables(response) {
  if (response.indexOf("PASS_ERROR") === 0) {
    throw new Error("GSFU: bad password");
  }
  if (response.indexOf(MSG_TBLS_DATA) !== 0) {
    throw new Error("GSFU: unexpected response: " + response.substring(0, 80));
  }
  var parsed = response.substring(MSG_TBLS_DATA.length);
  if (parsed.charAt(0) === " " || parsed.charAt(0) === "\n") {
    parsed = parsed.substring(1);
  }
  parsed = parsed.replace(/\r\n/g, "\n");
  var tables = {};
  var parts = parsed.split(TYPE_STRT);
  for (var i = 0; i < parts.length; i++) {
    if (!parts[i]) continue;
    var idx = parts[i].indexOf(TYPE_END);
    if (idx < 0) continue;
    var sheetName = parts[i].substring(0, idx);
    var jsonStr = parts[i].substring(idx + TYPE_END.length);
    if (sheetName.charAt(0) === "~") continue;
    tables[sheetName] = JSON.parse(jsonStr || "[]");
  }
  return tables;
}
function fetchAllTables(nk, _logger, ctx) {
  var url = ctx.env["GSFU_URL"];
  var ssid = ctx.env["GSFU_SSID"];
  var pass = ctx.env["GSFU_PASS"];
  if (!url || !ssid || !pass) {
    throw new Error("GSFU env missing: GSFU_URL / GSFU_SSID / GSFU_PASS");
  }
  var body = "action=" + encodeURIComponent("getAllTables") + "&ssid=" + encodeURIComponent(ssid) + "&pass=" + encodeURIComponent(pass);
  var res = nk.httpRequest(url, "post", {
    "Content-Type": "application/x-www-form-urlencoded"
  }, body, 120000);
  if (res.code < 200 || res.code >= 300) {
    throw new Error("GSFU HTTP " + res.code);
  }
  return unpackAllTables(res.body);
}

var SYSTEM_USER = "00000000-0000-0000-0000-000000000000";
var CatalogKey;
(function (CatalogKey) {
  CatalogKey["Buildings"] = "Buildings";
  CatalogKey["Characters"] = "Characters";
  CatalogKey["Constants"] = "Constants";
})(CatalogKey || (CatalogKey = {}));
var GameConstant;
(function (GameConstant) {
  GameConstant["ProfessionProductMultiply"] = "ProfessionProductMultiply";
  GameConstant["BuildingResourceLevelMultiply"] = "BuildingResourceLevelMultiply";
  GameConstant["HeroCommonMultiply"] = "HeroCommonMultiply";
  GameConstant["HeroRareMultiply"] = "HeroRareMultiply";
  GameConstant["HeroEpicMultiply"] = "HeroEpicMultiply";
  GameConstant["HeroTankDefHpCoefficient"] = "heroTankDefHpCoefficient";
  GameConstant["HeroSupportHpDefCoefficient"] = "heroSupportHPDefCoefficient";
})(GameConstant || (GameConstant = {}));
var BUILDINGS = {};
var CHARACTERS = {};
var CONSTANTS = {};
function getConstant(name, fallback) {
  var value = CONSTANTS[name];
  if (typeof value !== "number" || isNaN(value)) {
    return fallback;
  }
  return value;
}
function loadCatalog(ctx, logger, nk) {
  BUILDINGS = getCatalog(nk, CatalogKey.Buildings) || {};
  CHARACTERS = getCatalog(nk, CatalogKey.Characters) || {};
  CONSTANTS = getCatalog(nk, CatalogKey.Constants) || {};
  try {
    var tables = fetchAllTables(nk, logger, ctx);
    for (var _i = 0, _Object$keys = Object.keys(tables); _i < _Object$keys.length; _i++) {
      var sheetName = _Object$keys[_i];
      if (sheetName === CatalogKey.Buildings) {
        BUILDINGS = parseCatalog(logger, nk, CatalogKey.Buildings, tables[sheetName], tryParseBuilding) || {};
      } else if (sheetName === CatalogKey.Characters) {
        CHARACTERS = parseCatalog(logger, nk, CatalogKey.Characters, tables[sheetName], tryParseCharacter) || {};
      } else if (sheetName === CatalogKey.Constants) {
        CONSTANTS = parseConstants(logger, nk, tables[sheetName]);
      }
    }
  } catch (err) {
    logger.error("Failed to fetch/parse data from Google: %s", errorMessage(err));
    BUILDINGS = getCatalog(nk, CatalogKey.Buildings) || {};
    logger.warn("Using existing buildings catalog: %s items", Object.keys(BUILDINGS).length);
    CHARACTERS = getCatalog(nk, CatalogKey.Characters) || {};
    logger.warn("Using existing characters catalog: %s items", Object.keys(CHARACTERS).length);
    CONSTANTS = getCatalog(nk, CatalogKey.Constants) || {};
    logger.warn("Using existing constants catalog");
  }
}
function parseCatalog(logger, nk, catalogKey, sheet, parseRow) {
  logger.info("%s catalog is updating", catalogKey);
  var rows = asRows(sheet);
  var current = getCatalog(nk, catalogKey) || {};
  var next = {};
  var addedCount = 0;
  var updatedCount = 0;
  var skippedCount = 0;
  for (var i = 0; i < rows.length; i++) {
    var parsed = parseRow(logger, rows[i], i);
    if (!parsed) {
      skippedCount++;
      continue;
    }
    if (next[parsed.uid]) {
      logger.error("Duplicate %s Uid '%s' (row %s), skipped", catalogKey, parsed.uid, i);
      skippedCount++;
      continue;
    }
    next[parsed.uid] = parsed.info;
    if (!current[parsed.uid]) addedCount++;else if (!isSame(current[parsed.uid], parsed.info)) updatedCount++;
  }
  if (Object.keys(next).length === 0) {
    logger.error("No valid %s in sheet, storage not overwritten", catalogKey);
    return current;
  }
  var removedCount = 0;
  for (var _i2 = 0, _Object$keys2 = Object.keys(current); _i2 < _Object$keys2.length; _i2++) {
    var uid = _Object$keys2[_i2];
    if (!next[uid]) removedCount++;
  }
  if (addedCount === 0 && updatedCount === 0 && removedCount === 0) {
    logger.info("%s unchanged skipped=%d total=%d", catalogKey, skippedCount, Object.keys(next).length);
    return current;
  }
  setCatalog(nk, catalogKey, next);
  logger.info("%s added=%d updated=%d removed=%d skipped=%d total=%d", catalogKey, addedCount, updatedCount, removedCount, skippedCount, Object.keys(next).length);
  return next;
}
function parseConstants(logger, nk, sheet) {
  var _a;
  logger.info("%s catalog is updating", CatalogKey.Constants);
  var rows = asRows(sheet);
  var current = getCatalog(nk, CatalogKey.Constants) || {};
  var next = {};
  var appliedCount = 0;
  var skippedCount = 0;
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    var name = String((_a = row["Name"]) !== null && _a !== void 0 ? _a : "").trim();
    if (!name || name.charAt(0) === "~") {
      skippedCount++;
      continue;
    }
    if (next[name] !== undefined) {
      logger.error("Duplicate %s Name '%s' (row %s), skipped", CatalogKey.Constants, name, i);
      skippedCount++;
      continue;
    }
    next[name] = toNumber(row["Value"]);
    appliedCount++;
  }
  if (appliedCount === 0) {
    logger.error("No valid %s in sheet, storage not overwritten", CatalogKey.Constants);
    return current;
  }
  setCatalog(nk, CatalogKey.Constants, next);
  logger.info("%s applied=%d skipped=%d total=%d", CatalogKey.Constants, appliedCount, skippedCount, Object.keys(next).length);
  return next;
}
function toNumber(value) {
  if (typeof value === "number" && !isNaN(value)) return value;
  var parsed = parseFloat(String(value !== null && value !== void 0 ? value : ""));
  return isNaN(parsed) ? 0 : parsed;
}
function tryParseBuilding(logger, row, rowIndex) {
  var _a, _b, _c, _d, _e;
  try {
    var uid = String((_a = row["Uid"]) !== null && _a !== void 0 ? _a : "").trim();
    if (uid.includes("~")) return null;
    if (!uid) {
      logger.error("Buildings row %s: empty Uid, skipped", rowIndex);
      return null;
    }
    var prod = parseEnumCount(row["Production"]);
    var info = {
      cost: String((_b = row["Cost"]) !== null && _b !== void 0 ? _b : ""),
      product: String((_c = row["Production"]) !== null && _c !== void 0 ? _c : ""),
      profession: String(row["Profession"] || "None"),
      requirements: String((_d = row["Requirements"]) !== null && _d !== void 0 ? _d : ""),
      productionCost: getTimeInSeconds(row["Production Cost"]),
      type: String((_e = row["Type"]) !== null && _e !== void 0 ? _e : ""),
      productionType: prod ? prod.name : "",
      productionCount: prod ? prod.count : 0
    };
    return {
      uid: uid,
      info: info
    };
  } catch (err) {
    logger.error("Buildings row %s uid=%s: %s, skipped", rowIndex, row["Uid"], errorMessage(err));
    return null;
  }
}
function tryParseCharacter(logger, row, rowIndex) {
  var _a, _b, _c, _d;
  try {
    var uid = String((_a = row["Uid"]) !== null && _a !== void 0 ? _a : "").trim();
    if (uid.includes("~")) return null;
    if (!uid) {
      logger.error("Character row %s: empty Uid, skipped", rowIndex);
      return null;
    }
    var info = {
      rare: String((_b = row["Rare"]) !== null && _b !== void 0 ? _b : ""),
      "class": String((_c = row["Class"]) !== null && _c !== void 0 ? _c : ""),
      atk: Number(row["Atk"] || 0),
      def: Number(row["Def"] || 0),
      hp: Number(row["Hp"] || 0),
      lumberjack: Number(row["Lumberjack"] || 0),
      farmer: Number(row["Farmer"] || 0),
      miner: Number(row["Miner"] || 0),
      instructor: Number(row["Instructor"] || 0),
      doctor: Number(row["Doctor"] || 0),
      builder: Number(row["Builder"] || 0),
      unblocking: String((_d = row["Unblocking"]) !== null && _d !== void 0 ? _d : "")
    };
    return {
      uid: uid,
      info: info
    };
  } catch (err) {
    logger.error("Characters row %s uid=%s: %s, skipped", rowIndex, row["Uid"], errorMessage(err));
    return null;
  }
}
function isSame(a, b) {
  return canonicalJson(a) === canonicalJson(b);
}
function canonicalJson(value) {
  if (value === null || _typeof(value) !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    var items = [];
    for (var i = 0; i < value.length; i++) {
      items.push(canonicalJson(value[i]));
    }
    return "[" + items.join(",") + "]";
  }
  var obj = value;
  var keys = Object.keys(obj).sort();
  var parts = [];
  for (var k = 0; k < keys.length; k++) {
    var key = keys[k];
    parts.push(JSON.stringify(key) + ":" + canonicalJson(obj[key]));
  }
  return "{" + parts.join(",") + "}";
}
function getCatalog(nk, key) {
  var rows = nk.storageRead([{
    collection: "catalog",
    key: key,
    userId: SYSTEM_USER
  }]);
  if (!rows || !rows.length) return null;
  return rows[0].value;
}
function setCatalog(nk, key, items) {
  nk.storageWrite([{
    collection: "catalog",
    key: key,
    userId: SYSTEM_USER,
    value: items,
    permissionRead: 0,
    permissionWrite: 0
  }]);
}
function asRows(value) {
  return Array.isArray(value) ? value : [];
}
function errorMessage(err) {
  return err instanceof Error ? err.message : String(err);
}
function parseEnumCount(str) {
  var m = String(str || "").trim().match(/^([a-zA-Z_][a-zA-Z0-9_]*)\((\d+)\)$/);
  if (!m) return null;
  return {
    name: m[1],
    count: parseInt(m[2], 10)
  };
}
function getTimeInSeconds(timeInStr) {
  if (!timeInStr) {
    return 0;
  }
  var totalSeconds = 0;
  var timeParts = String(timeInStr).split(",");
  for (var i = 0; i < timeParts.length; i++) {
    var trimmedPart = timeParts[i].trim();
    if (!trimmedPart) {
      continue;
    }
    var openBracketIndex = trimmedPart.indexOf("(");
    var closeBracketIndex = trimmedPart.indexOf(")");
    if (openBracketIndex === -1 || closeBracketIndex === -1 || closeBracketIndex <= openBracketIndex) {
      continue;
    }
    var timeType = trimmedPart.substring(0, openBracketIndex).trim().toLowerCase();
    var valueStr = trimmedPart.substring(openBracketIndex + 1, closeBracketIndex).trim();
    var value = parseInt(valueStr, 10);
    if (isNaN(value) || value < 0) {
      continue;
    }
    if (timeType === "seconds") {
      totalSeconds += value;
    } else if (timeType === "minutes") {
      totalSeconds += value * 60;
    } else if (timeType === "hours") {
      totalSeconds += value * 3600;
    } else if (timeType === "days") {
      totalSeconds += value * 86400;
    }
  }
  return totalSeconds;
}

function getHeroRareMultiply(rare, level) {
  if (rare === "rare") {
    return getConstant(GameConstant.HeroRareMultiply, 0.05) * level;
  }
  if (rare === "epic") {
    return getConstant(GameConstant.HeroEpicMultiply, 0.03) * level;
  }
  return getConstant(GameConstant.HeroCommonMultiply, 0.0175) * level;
}
function asStringArray(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  var result = [];
  for (var i = 0; i < value.length; i++) {
    result.push(String(value[i] || ""));
  }
  return result;
}
function asObject(value) {
  return isPlainObject(value) ? value : null;
}
function isPlainObject(value) {
  return value !== null && _typeof(value) === "object" && !Array.isArray(value);
}

var SAVE_PLAYER_DATA$1 = "PlayerData";
var SAVE_WORLD_OBJECTS$1 = "WorldObjects";
var SAVE_BUILDINGS$1 = "buildings";
var SAVE_CHARACTERS$1 = "characters";
var SAVE_SQUADS = "squads";
var PLAYER_SQUAD_MARK = "PlayerSquad";
var RESOURCE_TYPES = ["wood", "food", "copper", "iron", "gold", "seconds"];
var SAVE_EXTRACT_TIME = "extractTime";
var SAVE_LEVEL = "level";
var SAVE_WORKER = "worker";
var SAVE_PROFESSIONS = "professions";
var SAVE_MODEL = "model";
var BUILDING_TYPE_RESOURCE$1 = "Resource";
function buildDefaultGameData() {
  return {
    PlayerData: {
      characters: {
        CommonHero1_0: {
          level: 1,
          model: "CommonHero1"
        }
      }
    },
    WorldObjects: {
      spawnResources: {
        SpawnFood1: {
          miningTime: 10,
          resourceCount: 1000,
          type: "food"
        },
        SpawnFood2: {
          miningTime: 10,
          resourceCount: 1000,
          type: "food"
        },
        SpawnWood2: {
          miningTime: 10,
          resourceCount: 1000,
          type: "food"
        },
        SpawnStone3: {
          miningTime: 10,
          resourceCount: 1000,
          type: "food"
        },
        SpawnStone4: {
          miningTime: 10,
          resourceCount: 1000,
          type: "food"
        },
        SpawnCooper1: {
          miningTime: 10,
          resourceCount: 1000,
          type: "copper"
        },
        SpawnCooper2: {
          miningTime: 10,
          resourceCount: 1000,
          type: "copper"
        },
        SpawnWood1: {
          miningTime: 10,
          resourceCount: 1500,
          type: "wood"
        }
      }
    }
  };
}
function createDefaultData(nk, logger, userId) {
  var collection = "save";
  var key = "game_data";
  var existing = nk.storageRead([{
    collection: collection,
    key: key,
    userId: userId
  }]);
  if (existing && existing.length > 0) {
    logger.info("Default data already exists for %s, skip", userId);
    return;
  }
  nk.storageWrite([{
    collection: collection,
    key: key,
    userId: userId,
    value: buildDefaultGameData(),
    permissionRead: 1,
    permissionWrite: 0
  }]);
  logger.info("Default game_data written for %s", userId);
}
function rpcSaveGameData(ctx, logger, nk, payload) {
  var userId = ctx.userId;
  if (!userId) {
    throw new Error("rpcSaveGameData: no session");
  }
  var body = JSON.parse(payload || "{}");
  var packedData = body.packedData;
  var mergeWithExisting = body.mergeWithExisting !== false;
  if (!packedData || _typeof(packedData) !== "object") {
    throw new Error("rpcSaveGameData: packedData required");
  }
  var saved = getData(nk, logger, userId, packedData, mergeWithExisting);
  return JSON.stringify(saved);
}
function getData(nk, _logger, userId, packedData, mergeWithExisting) {
  var collection = "save";
  var key = "game_data";
  var reads = nk.storageRead([{
    collection: collection,
    key: key,
    userId: userId
  }]);
  var existingData = {};
  if (reads && reads.length > 0 && reads[0].value) {
    existingData = reads[0].value;
  }
  var toWrite;
  if (mergeWithExisting) {
    if (packedData.PlayerData) {
      delete packedData.PlayerData.tookResources;
      delete packedData.PlayerData.resources;
    }
    applyBuildingExtract(existingData, packedData);
    toWrite = mergeDeep(existingData, packedData);
  } else {
    toWrite = packedData;
  }
  nk.storageWrite([{
    collection: collection,
    key: key,
    userId: userId,
    value: toWrite,
    permissionRead: 1,
    permissionWrite: 0
  }]);
  return toWrite;
}
function applyBuildingExtract(existing, incoming) {
  var incomingPlayer = incoming[SAVE_PLAYER_DATA$1];
  var incomingBuildings = incomingPlayer && incomingPlayer[SAVE_BUILDINGS$1];
  if (!incomingBuildings) return;
  var now = Math.floor(Date.now() / 1000);
  Object.keys(incomingBuildings).forEach(function (uid) {
    var incomingBuild = incomingBuildings[uid];
    if (!incomingBuild || incomingBuild[SAVE_EXTRACT_TIME] == null) return;
    var existingPlayer = existing[SAVE_PLAYER_DATA$1];
    var savedBuild = existingPlayer && existingPlayer[SAVE_BUILDINGS$1] && existingPlayer[SAVE_BUILDINGS$1][uid];
    if (!savedBuild || savedBuild[SAVE_EXTRACT_TIME] == null) return;
    var catalog = BUILDINGS[uid];
    if (!catalog || catalog.type !== BUILDING_TYPE_RESOURCE$1) return;
    var nextTime = Math.min(Number(incomingBuild[SAVE_EXTRACT_TIME]), now);
    var prevTime = Number(savedBuild[SAVE_EXTRACT_TIME]);
    var delta = nextTime - prevTime;
    if (delta <= 0 || catalog.productionCost <= 0) return;
    var level = Number(savedBuild[SAVE_LEVEL]) || 1;
    var perTick = calculateIncreasedResourceExtraction(catalog.productionCount, level);
    var profLv = getWorkerProfessionLevel(existing, savedBuild[SAVE_WORKER], catalog.profession);
    if (profLv > 0) {
      var productMul = getProfessionProductMultiply();
      perTick = perTick + Math.floor(profLv * productMul * perTick);
    }
    var ticks = Math.floor(delta / catalog.productionCost);
    var amount = perTick * ticks;
    if (amount > 0) {
      addPlayerResources(existing, catalog.productionType, amount);
    }
  });
}
function calculateIncreasedResourceExtraction(baseCount, buildingLevel) {
  var levelMultiply = getConstant(GameConstant.BuildingResourceLevelMultiply, 1.25);
  return Math.floor(baseCount * Math.pow(levelMultiply, buildingLevel - 1));
}
function getProfessionProductMultiply() {
  return getConstant(GameConstant.ProfessionProductMultiply, 0.5);
}
function getWorkerProfessionLevel(existing, workerUid, profession) {
  if (!workerUid || !profession) {
    return 0;
  }
  var uid = String(workerUid);
  var existingPlayer = existing[SAVE_PLAYER_DATA$1];
  var characters = existingPlayer && existingPlayer[SAVE_CHARACTERS$1];
  var worker = characters && characters[uid];
  if (!worker) {
    return 0;
  }
  var fromSave = worker[SAVE_PROFESSIONS] && worker[SAVE_PROFESSIONS][profession];
  var saveLevel = Number(fromSave);
  if (saveLevel > 0) {
    return saveLevel;
  }
  var modelUid = String(worker[SAVE_MODEL] || uid);
  var catalog = CHARACTERS[modelUid];
  if (!catalog) {
    return 0;
  }
  var field = profession.toLowerCase();
  var fromCatalog = Number(catalog[field]);
  return fromCatalog > 0 ? fromCatalog : 0;
}
function mergeDeep(target, source) {
  if (!target || _typeof(target) !== "object" || Array.isArray(target)) {
    target = {};
  }
  var result = cloneJson(target);
  Object.keys(source).forEach(function (name) {
    var srcVal = source[name];
    var dstVal = result[name];
    if (dstVal === undefined) {
      result[name] = cloneJson(srcVal);
    } else if (isPlainObject(srcVal) && isPlainObject(dstVal)) {
      result[name] = mergeDeep(dstVal, srcVal);
    } else {
      result[name] = cloneJson(srcVal);
    }
  });
  return result;
}
function cloneJson(v) {
  return JSON.parse(JSON.stringify(v));
}
function rpcExtractResource(ctx, logger, nk, payload) {
  var userId = ctx.userId;
  if (!userId) {
    throw new Error("rpcExtractResource: no session");
  }
  var uid = JSON.parse(payload || "{}").uid;
  if (!uid) {
    throw new Error("rpcExtractResource: uid required");
  }
  var reads = nk.storageRead([{
    collection: "save",
    key: "game_data",
    userId: userId
  }]);
  if (!reads || reads.length === 0) {
    throw new Error("rpcExtractResource: no save");
  }
  var saveData = reads[0].value;
  var worldObjects = saveData.WorldObjects;
  var spawnResources = worldObjects && worldObjects.spawnResources;
  var spawn = spawnResources && spawnResources[uid];
  if (!spawn || !spawnResources) {
    logger.info("extract skip, no spawn %s for %s", uid, userId);
    return JSON.stringify(saveData);
  }
  var count = spawn.resourceCount;
  var type = spawn.type;
  if (typeof count === "number" && count > 0 && type) {
    addPlayerResources(saveData, String(type), count);
  }
  delete spawnResources[uid];
  nk.storageWrite([{
    collection: "save",
    key: "game_data",
    userId: userId,
    value: saveData,
    permissionRead: 1,
    permissionWrite: 0
  }]);
  return JSON.stringify(saveData);
}
function addPlayerResources(saveData, resourceType, resourceCount) {
  if (!saveData.PlayerData) {
    saveData.PlayerData = {};
  }
  if (!saveData.PlayerData.resources) {
    saveData.PlayerData.resources = {};
  }
  var current = saveData.PlayerData.resources[resourceType] || 0;
  saveData.PlayerData.resources[resourceType] = current + resourceCount;
}
function readCharacterHp(characterData) {
  if (characterData.hp != null && !isNaN(Number(characterData.hp))) {
    return Number(characterData.hp);
  }
  return getHeroHp(String(characterData.model || ""), Number(characterData.level) || 0);
}
function getHeroHp(modelUid, level) {
  var catalog = CHARACTERS[modelUid];
  if (!catalog) {
    return 0;
  }
  var baseHp = Number(catalog.hp) || 0;
  if (level < 2) {
    return baseHp;
  }
  var rareMultiply = getHeroRareMultiply(String(catalog.rare || ""), level);
  var classCoefficient = 0;
  var characterClass = String(catalog["class"] || "");
  if (characterClass === "Tank") {
    classCoefficient = getConstant(GameConstant.HeroTankDefHpCoefficient, 0.75);
  } else if (characterClass === "Support") {
    classCoefficient = getConstant(GameConstant.HeroSupportHpDefCoefficient, 0.5);
  }
  return Math.trunc(baseHp + baseHp * (rareMultiply + classCoefficient));
}
function markEnemySquadDead(allData, squadUids) {
  var enemySquadUid = findEnemySquad(squadUids);
  if (!enemySquadUid) {
    return;
  }
  if (!isPlainObject(allData[SAVE_WORLD_OBJECTS$1])) {
    allData[SAVE_WORLD_OBJECTS$1] = {};
  }
  if (!isPlainObject(allData[SAVE_WORLD_OBJECTS$1][enemySquadUid])) {
    allData[SAVE_WORLD_OBJECTS$1][enemySquadUid] = {};
  }
  allData[SAVE_WORLD_OBJECTS$1][enemySquadUid].dead = true;
}
function clearSquadPosition(allData, runner) {
  var squadData = getSquad(allData, runner);
  if (!squadData) {
    return;
  }
  delete squadData.position;
}
function getSquad(allData, runner) {
  var squadUid = String(runner || "");
  if (!squadUid) {
    return null;
  }
  var playerData = asObject(allData[SAVE_PLAYER_DATA$1]);
  var squads = playerData && asObject(playerData[SAVE_SQUADS]);
  if (!squads) {
    return null;
  }
  return asObject(squads[squadUid]);
}
function indexOfPlayerSquad(uids) {
  for (var i = 0; i < uids.length; i++) {
    if (uids[i].indexOf(PLAYER_SQUAD_MARK) !== -1) {
      return i;
    }
  }
  return -1;
}
function findEnemySquad(uids) {
  for (var i = 0; i < uids.length; i++) {
    if (uids[i].indexOf(PLAYER_SQUAD_MARK) === -1) {
      return uids[i];
    }
  }
  return null;
}
function resourceTypeName(value) {
  var name = String(value || "").toLowerCase();
  for (var i = 0; i < RESOURCE_TYPES.length; i++) {
    if (RESOURCE_TYPES[i] === name) {
      return RESOURCE_TYPES[i];
    }
  }
  return null;
}

var SAVE_COLLECTION = "save";
var SAVE_KEY = "game_data";
var SAVE_TASKS = "tasks";
var SAVE_PLAYER_DATA = "PlayerData";
var SAVE_WORLD_OBJECTS = "WorldObjects";
var SAVE_BUILDINGS = "buildings";
var SAVE_CHARACTERS = "characters";
var SAVE_SPAWN_RESOURCES = "spawnResources";
var BUILDING_TYPE_RESOURCE = "Resource";
var TaskType = {
  ResourceTask: "ResourceTask",
  BuildTask: "BuildTask",
  TrainTask: "TrainTask",
  ManualAttackTask: "ManualAttackTask",
  QueueTask: "QueueTask",
  SquadWalkTask: "SquadWalkTask",
  SquadReturnTask: "SquadReturnTask",
  AutoAttackTask: "AutoAttackTask"
};
function afterReadGameData(_ctx, logger, nk, data, _request) {
  var objects = data && data.objects;
  if (!objects) {
    return;
  }
  for (var i = 0; i < objects.length; i++) {
    var obj = objects[i];
    if (!obj || obj.collection !== SAVE_COLLECTION || obj.key !== SAVE_KEY || !obj.value) {
      continue;
    }
    if (!checkDoneTasks(obj.value)) {
      continue;
    }
    nk.storageWrite([{
      collection: obj.collection,
      key: obj.key,
      userId: obj.userId,
      value: obj.value,
      version: obj.version,
      permissionRead: obj.permissionRead,
      permissionWrite: obj.permissionWrite
    }]);
    logger.info("checkDoneTasks: updated save/game_data for %s", obj.userId);
  }
}
function checkDoneTasks(allData) {
  var tasksObj = allData[SAVE_TASKS];
  if (!isPlainObject(tasksObj)) {
    return false;
  }
  var now = Math.floor(Date.now() / 1000);
  var keysToDelete = [];
  var keys = Object.keys(tasksObj);
  for (var i = 0; i < keys.length; i++) {
    var taskKey = keys[i];
    var taskData = tasksObj[taskKey];
    if (!isPlainObject(taskData)) {
      continue;
    }
    var finishTime = Number(taskData.finishTime);
    if (isNaN(finishTime) || finishTime > now) {
      continue;
    }
    finishTask(allData, taskData);
    keysToDelete.push(taskKey);
  }
  for (var d = 0; d < keysToDelete.length; d++) {
    delete tasksObj[keysToDelete[d]];
  }
  return keysToDelete.length > 0;
}
function finishTask(allData, taskData) {
  var taskType = String(taskData.type || "");
  if (taskType === TaskType.AutoAttackTask || taskType === TaskType.ManualAttackTask) {
    finishAttackTask(allData, taskData);
  } else if (taskType === TaskType.BuildTask) {
    finishBuildTask(allData, taskData);
  } else if (taskType === TaskType.QueueTask) {
    finishQueueTask(allData, taskData);
  } else if (taskType === TaskType.ResourceTask) {
    finishResourceTask(allData, taskData);
  } else if (taskType === TaskType.SquadReturnTask) {
    clearSquadPosition(allData, taskData.runner);
  } else if (taskType === TaskType.SquadWalkTask) {
    finishSquadWalkTask(allData, taskData);
  } else if (taskType === TaskType.TrainTask) {
    return;
  }
}
function finishAttackTask(allData, taskData) {
  var battleData = asObject(taskData.battleData);
  if (!battleData) {
    return;
  }
  var squadUids = asStringArray(battleData.squadControllersUIDs);
  var playerSquadIndex = indexOfPlayerSquad(squadUids);
  var playerData = asObject(allData[SAVE_PLAYER_DATA]);
  var charactersData = playerData && asObject(playerData[SAVE_CHARACTERS]);
  if (!charactersData) {
    return;
  }
  var steps = Array.isArray(battleData.battleSteps) ? battleData.battleSteps : [];
  var playerCharactersHp = {};
  for (var i = 0; i < steps.length; i++) {
    var step = steps[i];
    if (!isPlainObject(step) || Number(step.squadTurnIndex) === playerSquadIndex) {
      continue;
    }
    var actions = Array.isArray(step.actions) ? step.actions : [];
    for (var x = 0; x < actions.length; x++) {
      var battleAction = actions[x];
      if (!isPlainObject(battleAction) || Number(battleAction.squadTargetIndex) !== playerSquadIndex) {
        continue;
      }
      var targetCharacterUid = String(battleAction.characterTargetUid || "");
      var character = asObject(charactersData[targetCharacterUid]);
      if (!targetCharacterUid || !character) {
        continue;
      }
      if (playerCharactersHp[targetCharacterUid] === undefined) {
        playerCharactersHp[targetCharacterUid] = readCharacterHp(character);
      }
      playerCharactersHp[targetCharacterUid] += Number(battleAction.value) || 0;
    }
  }
  var isPlayerWinner = false;
  var hpKeys = Object.keys(playerCharactersHp);
  for (var h = 0; h < hpKeys.length; h++) {
    var uid = hpKeys[h];
    var hp = playerCharactersHp[uid];
    charactersData[uid].hp = hp < 0 ? 0 : hp;
    if (hp > 0) {
      isPlayerWinner = true;
    }
  }
  if (isPlayerWinner) {
    markEnemySquadDead(allData, squadUids);
  } else if (playerSquadIndex >= 0) {
    clearSquadPosition(allData, squadUids[playerSquadIndex]);
  }
}
function finishBuildTask(allData, taskData) {
  var buildingUid = taskData.buildingUid;
  if (!buildingUid) {
    return;
  }
  var playerData = asObject(allData[SAVE_PLAYER_DATA]);
  if (!playerData) {
    return;
  }
  if (!isPlainObject(playerData[SAVE_BUILDINGS])) {
    playerData[SAVE_BUILDINGS] = {};
  }
  var uid = String(buildingUid);
  if (!isPlainObject(playerData[SAVE_BUILDINGS][uid])) {
    playerData[SAVE_BUILDINGS][uid] = {};
  }
  var buildingData = playerData[SAVE_BUILDINGS][uid];
  var currentLevel = buildingData.level == null || isNaN(Number(buildingData.level)) ? 0 : Number(buildingData.level);
  var taskLevel = Number(taskData.level);
  if (!isNaN(taskLevel) && taskLevel > currentLevel) {
    buildingData.level = taskLevel;
  }
  if (currentLevel === 0) {
    var catalog = BUILDINGS[uid];
    if (catalog && catalog.type === BUILDING_TYPE_RESOURCE) {
      buildingData.extractTime = taskData.finishTime;
    }
  }
}
function finishQueueTask(allData, taskData) {
  var queue = taskData.queue;
  if (!Array.isArray(queue)) {
    return;
  }
  for (var i = 0; i < queue.length; i++) {
    if (isPlainObject(queue[i])) {
      finishTask(allData, queue[i]);
    }
  }
}
function finishResourceTask(allData, taskData) {
  var resourceUid = taskData.resourceUid;
  if (!resourceUid) {
    return;
  }
  var worldData = asObject(allData[SAVE_WORLD_OBJECTS]);
  var spawnResources = worldData && asObject(worldData[SAVE_SPAWN_RESOURCES]);
  if (!spawnResources) {
    return;
  }
  var uid = String(resourceUid);
  var spawn = asObject(spawnResources[uid]);
  if (!spawn) {
    return;
  }
  var resourceType = resourceTypeName(spawn.type);
  var resourceCount = Number(spawn.resourceCount);
  if (resourceType && !isNaN(resourceCount) && resourceCount > 0) {
    addPlayerResources(allData, resourceType, resourceCount);
  }
  delete spawnResources[uid];
}
function finishSquadWalkTask(allData, taskData) {
  var squadData = getSquad(allData, taskData.runner);
  if (!squadData) {
    return;
  }
  var path = asObject(taskData.path);
  if (!path || !Array.isArray(path.toPos)) {
    return;
  }
  squadData.position = path.toPos;
}

function InitModule(ctx, logger, nk, initializer) {
  loadCatalog(ctx, logger, nk);
  initializer.registerAfterAuthenticateEmail(afterAuthenticateCreateDefaultData);
  initializer.registerAfterAuthenticateDevice(afterAuthenticateCreateDefaultData);
  initializer.registerAfterAuthenticateGoogle(afterAuthenticateCreateDefaultData);
  initializer.registerAfterAuthenticateApple(afterAuthenticateCreateDefaultData);
  logger.info("InitModule: after-authenticate hooks registered");
  initializer.registerRpc("save_game_data", rpcSaveGameData);
  initializer.registerRpc("extract_resource", rpcExtractResource);
  initializer.registerAfterReadStorageObjects(afterReadGameData);
}
function afterAuthenticateCreateDefaultData(ctx, logger, nk, data, _request) {
  if (!data.created) {
    return;
  }
  var userId = ctx.userId;
  if (!userId) {
    logger.error("createDefaultData skipped: no userId");
    return;
  }
  try {
    createDefaultData(nk, logger, userId);
  } catch (err) {
    var message = err instanceof Error ? err.message : String(err);
    logger.error("createDefaultData failed for %s: %s", userId, message);
    throw err;
  }
}
!InitModule && InitModule.bind(null);
