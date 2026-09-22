import { BUILDINGS } from "./data_parce";
import {
    addPlayerResources,
    clearSquadPosition,
    getSquad,
    indexOfPlayerSquad,
    markEnemySquadDead,
    readCharacterHp,
    resourceTypeName
} from "./save";
import { asObject, asStringArray, isPlainObject, JsonObject } from "./utility";

const SAVE_COLLECTION = "save";
const SAVE_KEY = "game_data";
const SAVE_TASKS = "tasks";
const SAVE_PLAYER_DATA = "PlayerData";
const SAVE_WORLD_OBJECTS = "WorldObjects";
const SAVE_BUILDINGS = "buildings";
const SAVE_CHARACTERS = "characters";
const SAVE_SPAWN_RESOURCES = "spawnResources";
const BUILDING_TYPE_RESOURCE = "Resource";

const TaskType = {
    ResourceTask: "ResourceTask",
    BuildTask: "BuildTask",
    TrainTask: "TrainTask",
    ManualAttackTask: "ManualAttackTask",
    QueueTask: "QueueTask",
    SquadWalkTask: "SquadWalkTask",
    SquadReturnTask: "SquadReturnTask",
    AutoAttackTask: "AutoAttackTask"
};

export function afterReadGameData(
    _ctx: nkruntime.Context,
    logger: nkruntime.Logger,
    nk: nkruntime.Nakama,
    data: nkruntime.StorageObjects,
    _request: nkruntime.ReadStorageObjectsRequest
): void {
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

function checkDoneTasks(allData: JsonObject): boolean {
    var tasksObj = allData[SAVE_TASKS];
    if (!isPlainObject(tasksObj)) {
        return false;
    }
    var now = Math.floor(Date.now() / 1000);
    var keysToDelete: string[] = [];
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

function finishTask(allData: JsonObject, taskData: JsonObject): void {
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

function finishAttackTask(allData: JsonObject, taskData: JsonObject): void {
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
    var playerCharactersHp: { [uid: string]: number } = {};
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

function finishBuildTask(allData: JsonObject, taskData: JsonObject): void {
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
    var currentLevel = buildingData.level == null || isNaN(Number(buildingData.level))
        ? 0
        : Number(buildingData.level);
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

function finishQueueTask(allData: JsonObject, taskData: JsonObject): void {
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

function finishResourceTask(allData: JsonObject, taskData: JsonObject): void {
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

function finishSquadWalkTask(allData: JsonObject, taskData: JsonObject): void {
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
