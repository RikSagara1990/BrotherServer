import { BUILDINGS, CHARACTERS, CharacterInfo, GameConstant, getConstant } from "./data_parce";

type JsonObject = { [key: string]: any };

// JSON-ключи сейва — как pathWraps в DataManager.TryToGetExtractResourceData
const SAVE_PLAYER_DATA = "PlayerData";
const SAVE_BUILDINGS = "buildings";
const SAVE_CHARACTERS = "characters";
const SAVE_EXTRACT_TIME = "extractTime";
const SAVE_LEVEL = "level";
const SAVE_WORKER = "worker";
const SAVE_PROFESSIONS = "professions";
const SAVE_MODEL = "model";

// BuildingType.Resource в CustomClasses.cs
const BUILDING_TYPE_RESOURCE = "Resource";

function buildDefaultGameData(): JsonObject {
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
                SpawnFood1: { miningTime: 10, resourceCount: 1000, type: "food" },
                SpawnFood2: { miningTime: 10, resourceCount: 1000, type: "food" },
                SpawnWood2: { miningTime: 10, resourceCount: 1000, type: "food" },
                SpawnStone3: { miningTime: 10, resourceCount: 1000, type: "food" },
                SpawnStone4: { miningTime: 10, resourceCount: 1000, type: "food" },
                SpawnCooper1: { miningTime: 10, resourceCount: 1000, type: "copper" },
                SpawnCooper2: { miningTime: 10, resourceCount: 1000, type: "copper" },
                SpawnWood1: { miningTime: 10, resourceCount: 1500, type: "wood" }
            }
        }
    };
}

export function createDefaultData(nk: nkruntime.Nakama, logger: nkruntime.Logger, userId: string): void {
    var collection = "save";
    var key = "game_data";
    var existing = nk.storageRead([
        { collection: collection, key: key, userId: userId }
    ]);
    if (existing && existing.length > 0) {
        logger.info("Default data already exists for %s, skip", userId);
        return;
    }
    nk.storageWrite([
        {
            collection: collection,
            key: key,
            userId: userId,
            value: buildDefaultGameData(),
            permissionRead: 1,
            permissionWrite: 0
        }
    ]);
    logger.info("Default game_data written for %s", userId);
}

export function rpcSaveGameData(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
    var userId = ctx.userId;
    if (!userId) {
        throw new Error("rpcSaveGameData: no session");
    }
    var body = JSON.parse(payload || "{}");
    var packedData = body.packedData;
    var mergeWithExisting = body.mergeWithExisting !== false;
    if (!packedData || typeof packedData !== "object") {
        throw new Error("rpcSaveGameData: packedData required");
    }
    var saved = getData(nk, logger, userId, packedData, mergeWithExisting);
    return JSON.stringify(saved);
}

function getData(nk: nkruntime.Nakama, _logger: nkruntime.Logger, userId: string, packedData: JsonObject, mergeWithExisting: boolean): JsonObject {
    var collection = "save";
    var key = "game_data";
    var reads = nk.storageRead([
        { collection: collection, key: key, userId: userId }
    ]);
    var existingData: JsonObject = {};
    if (reads && reads.length > 0 && reads[0].value) {
        existingData = reads[0].value;
    }
    var toWrite: JsonObject;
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
    nk.storageWrite([
        {
            collection: collection,
            key: key,
            userId: userId,
            value: toWrite,
            permissionRead: 1,
            permissionWrite: 0
        }
    ]);
    return toWrite;
}

function applyBuildingExtract(existing: JsonObject, incoming: JsonObject): void {
    var incomingPlayer = incoming[SAVE_PLAYER_DATA];
    var incomingBuildings = incomingPlayer && incomingPlayer[SAVE_BUILDINGS];
    if (!incomingBuildings) return;
    var now = Math.floor(Date.now() / 1000);
    Object.keys(incomingBuildings).forEach(function (uid) {
        var incomingBuild = incomingBuildings[uid];
        if (!incomingBuild || incomingBuild[SAVE_EXTRACT_TIME] == null) return;
        var existingPlayer = existing[SAVE_PLAYER_DATA];
        var savedBuild = existingPlayer
            && existingPlayer[SAVE_BUILDINGS]
            && existingPlayer[SAVE_BUILDINGS][uid];
        if (!savedBuild || savedBuild[SAVE_EXTRACT_TIME] == null) return;
        var catalog = BUILDINGS[uid];
        if (!catalog || catalog.type !== BUILDING_TYPE_RESOURCE) return;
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

function calculateIncreasedResourceExtraction(baseCount: number, buildingLevel: number): number {
    var levelMultiply = getConstant(GameConstant.BuildingResourceLevelMultiply, 1.25);
    return Math.floor(baseCount * Math.pow(levelMultiply, buildingLevel - 1));
}

function getProfessionProductMultiply(): number {
    return getConstant(GameConstant.ProfessionProductMultiply, 0.5);
}

function getWorkerProfessionLevel(
    existing: JsonObject,
    workerUid: unknown,
    profession: string
): number {
    if (!workerUid || !profession) {
        return 0;
    }
    var uid = String(workerUid);
    var existingPlayer = existing[SAVE_PLAYER_DATA];
    var characters = existingPlayer && existingPlayer[SAVE_CHARACTERS];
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
    var field = profession.toLowerCase() as keyof CharacterInfo;
    var fromCatalog = Number(catalog[field]);
    return fromCatalog > 0 ? fromCatalog : 0;
}

function mergeDeep(target: unknown, source: JsonObject): JsonObject {
    if (!target || typeof target !== "object" || Array.isArray(target)) {
        target = {};
    }
    var result = cloneJson(target) as JsonObject;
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

function isPlainObject(v: unknown): v is JsonObject {
    return v !== null && typeof v === "object" && !Array.isArray(v);
}

function cloneJson(v: unknown): unknown {
    return JSON.parse(JSON.stringify(v));
}

export function rpcExtractResource(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
    var userId = ctx.userId;
    if (!userId) {
        throw new Error("rpcExtractResource: no session");
    }
    var uid = JSON.parse(payload || "{}").uid;
    if (!uid) {
        throw new Error("rpcExtractResource: uid required");
    }
    var reads = nk.storageRead([
        { collection: "save", key: "game_data", userId: userId }
    ]);
    if (!reads || reads.length === 0) {
        throw new Error("rpcExtractResource: no save");
    }
    var saveData = reads[0].value as JsonObject;
    var worldObjects = saveData.WorldObjects as JsonObject | undefined;
    var spawnResources = worldObjects && worldObjects.spawnResources as JsonObject | undefined;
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

function addPlayerResources(saveData: JsonObject, resourceType: string, resourceCount: number): void {
    if (!saveData.PlayerData) {
        saveData.PlayerData = {};
    }
    if (!saveData.PlayerData.resources) {
        saveData.PlayerData.resources = {};
    }
    var current = saveData.PlayerData.resources[resourceType] || 0;
    saveData.PlayerData.resources[resourceType] = current + resourceCount;
}
