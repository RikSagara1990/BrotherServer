import { fetchAllTables } from "./google_parce";

const SYSTEM_USER = "00000000-0000-0000-0000-000000000000";

export type BuildingRow = { [key: string]: unknown };
export type BuildingInfo = {
    cost: string;
    product: string;
    profession: string;
    requirements: string;
    productionCost: number;
    type: string;
    productionType: string;
    productionCount: number;
};

export type CharacterInfo = {
    rare: string;
    class: string;
    atk: number;
    def: number;
    hp: number;
    lumberjack: number;
    farmer: number;
    miner: number;
    instructor: number;
    doctor: number;
    builder: number;
    unblocking: string;
}

enum CatalogKey {
    Buildings = "Buildings",
    Characters = "Characters",
    Constants = "Constants",
}

export enum GameConstant {
    ProfessionProductMultiply = "ProfessionProductMultiply",
    BuildingResourceLevelMultiply = "BuildingResourceLevelMultiply",
    HeroCommonMultiply = "HeroCommonMultiply",
    HeroRareMultiply = "HeroRareMultiply",
    HeroEpicMultiply = "HeroEpicMultiply",
    HeroTankDefHpCoefficient = "heroTankDefHpCoefficient",
    HeroSupportHpDefCoefficient = "heroSupportHPDefCoefficient",
}

type CatalogMap<T> = { [uid: string]: T };

export type GameConstantsInfo = { [name: string]: number };

export var BUILDINGS: { [uid: string]: BuildingInfo } = {};
export var CHARACTERS: { [uid: string]: CharacterInfo } = {};
export var CONSTANTS: GameConstantsInfo = {};

export function getConstant(name: GameConstant, fallback: number): number {
    var value = CONSTANTS[name];
    if (typeof value !== "number" || isNaN(value)) {
        return fallback;
    }
    return value;
}

export function loadCatalog(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama): void {
    BUILDINGS = getCatalog<{ [uid: string]: BuildingInfo }>(nk, CatalogKey.Buildings) || {};
    CHARACTERS = getCatalog<{ [uid: string]: CharacterInfo }>(nk, CatalogKey.Characters) || {};
    CONSTANTS = getCatalog<GameConstantsInfo>(nk, CatalogKey.Constants) || {};
    try {
        var tables = fetchAllTables(nk, logger, ctx);
        for (var sheetName of Object.keys(tables)) {
            if (sheetName === (CatalogKey.Buildings as string)) {
                BUILDINGS = parseCatalog(logger, nk, CatalogKey.Buildings, tables[sheetName], tryParseBuilding) || {};
            } else if (sheetName === (CatalogKey.Characters as string)) {
                CHARACTERS = parseCatalog(logger, nk, CatalogKey.Characters, tables[sheetName], tryParseCharacter) || {};
            } else if (sheetName === (CatalogKey.Constants as string)) {
                CONSTANTS = parseConstants(logger, nk, tables[sheetName]);
            }
        }
    } catch (err) {
        logger.error("Failed to fetch/parse data from Google: %s", errorMessage(err));
        BUILDINGS = getCatalog<{ [uid: string]: BuildingInfo }>(nk, CatalogKey.Buildings) || {};
        logger.warn("Using existing buildings catalog: %s items", Object.keys(BUILDINGS).length);
        CHARACTERS = getCatalog<{ [uid: string]: CharacterInfo }>(nk, CatalogKey.Characters) || {};
        logger.warn("Using existing characters catalog: %s items", Object.keys(CHARACTERS).length);
        CONSTANTS = getCatalog<GameConstantsInfo>(nk, CatalogKey.Constants) || {};
        logger.warn("Using existing constants catalog");
    }
}

type Parsed<T> = { uid: string, info: T };
type ParseRow<T> = (
    logger: nkruntime.Logger,
    row: BuildingRow,
    rowIndex: number
) => Parsed<T> | null;

function parseCatalog<T>(
    logger: nkruntime.Logger,
    nk: nkruntime.Nakama,
    catalogKey: CatalogKey,
    sheet: unknown,
    parseRow: ParseRow<T>
): CatalogMap<T> | null {
    logger.info("%s catalog is updating", catalogKey);
    var rows = asRows(sheet);
    var current = getCatalog<CatalogMap<T>>(nk, catalogKey) || {};
    var next: CatalogMap<T> = {};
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
        if (!current[parsed.uid]) addedCount++;
        else if (!isSame(current[parsed.uid], parsed.info)) updatedCount++;
    }
    if (Object.keys(next).length === 0) {
        logger.error("No valid %s in sheet, storage not overwritten", catalogKey);
        return current;
    }
    var removedCount = 0;
    for (var uid of Object.keys(current)) {
        if (!next[uid]) removedCount++;
    }
    if (addedCount === 0 && updatedCount === 0 && removedCount === 0) {
        logger.info("%s unchanged skipped=%d total=%d",
            catalogKey, skippedCount, Object.keys(next).length);
        return current;
    }
    setCatalog(nk, catalogKey, next);
    logger.info("%s added=%d updated=%d removed=%d skipped=%d total=%d",
        catalogKey, addedCount, updatedCount, removedCount, skippedCount, Object.keys(next).length);
    return next;
}


function parseConstants(logger: nkruntime.Logger, nk: nkruntime.Nakama, sheet: unknown): GameConstantsInfo {
    logger.info("%s catalog is updating", CatalogKey.Constants);
    var rows = asRows(sheet);
    var current = getCatalog<GameConstantsInfo>(nk, CatalogKey.Constants) || {};
    var next: GameConstantsInfo = {};
    var appliedCount = 0;
    var skippedCount = 0;
    for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        var name = String(row["Name"] ?? "").trim();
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

function toNumber(value: unknown): number {
    if (typeof value === "number" && !isNaN(value)) return value;
    var parsed = parseFloat(String(value ?? ""));
    return isNaN(parsed) ? 0 : parsed;
}

function tryParseBuilding(
    logger: nkruntime.Logger,
    row: BuildingRow,
    rowIndex: number
): { uid: string, info: BuildingInfo } | null {
    try {
        var uid = String(row["Uid"] ?? "").trim();
        if (uid.includes("~"))
            return null;

        if (!uid) {
            logger.error("Buildings row %s: empty Uid, skipped", rowIndex);
            return null;
        }
        var prod = parseEnumCount(row["Production"]);
        var info: BuildingInfo = {
            cost: String(row["Cost"] ?? ""),
            product: String(row["Production"] ?? ""),
            profession: String(row["Profession"] || "None"),
            requirements: String(row["Requirements"] ?? ""),
            productionCost: getTimeInSeconds(row["Production Cost"]),
            type: String(row["Type"] ?? ""),
            productionType: prod ? prod.name : "",
            productionCount: prod ? prod.count : 0
        };
        return { uid: uid, info: info };
    } catch (err) {
        logger.error("Buildings row %s uid=%s: %s, skipped",
            rowIndex, row["Uid"], errorMessage(err));
        return null;
    }
}

function tryParseCharacter(
    logger: nkruntime.Logger,
    row: BuildingRow,
    rowIndex: number
): { uid: string, info: CharacterInfo } | null {
    try {
        var uid = String(row["Uid"] ?? "").trim();
        if (uid.includes("~"))
            return null;

        if (!uid) {
            logger.error("Character row %s: empty Uid, skipped", rowIndex);
            return null;
        }

        var info: CharacterInfo = {
            rare: String(row["Rare"] ?? ""),
            class: String(row["Class"] ?? ""),
            atk: Number(row["Atk"] || 0),
            def: Number(row["Def"] || 0),
            hp: Number(row["Hp"] || 0),
            lumberjack: Number(row["Lumberjack"] || 0),
            farmer: Number(row["Farmer"] || 0),
            miner: Number(row["Miner"] || 0),
            instructor: Number(row["Instructor"] || 0),
            doctor: Number(row["Doctor"] || 0),
            builder: Number(row["Builder"] || 0),
            unblocking: String(row["Unblocking"] ?? ""),
        };
        return { uid: uid, info: info };
    } catch (err) {
        logger.error("Characters row %s uid=%s: %s, skipped",
            rowIndex, row["Uid"], errorMessage(err));
        return null;
    }
}

function isSame<T>(a: T, b: T): boolean {
    return canonicalJson(a) === canonicalJson(b);
}

function canonicalJson(value: unknown): string {
    if (value === null || typeof value !== "object") {
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        var items: string[] = [];
        for (var i = 0; i < value.length; i++) {
            items.push(canonicalJson(value[i]));
        }
        return "[" + items.join(",") + "]";
    }
    var obj = value as { [key: string]: unknown };
    var keys = Object.keys(obj).sort();
    var parts: string[] = [];
    for (var k = 0; k < keys.length; k++) {
        var key = keys[k];
        parts.push(JSON.stringify(key) + ":" + canonicalJson(obj[key]));
    }
    return "{" + parts.join(",") + "}";
}

function getCatalog<T>(nk: nkruntime.Nakama, key: CatalogKey): T | null {
    var rows = nk.storageRead([{
        collection: "catalog",
        key: key,
        userId: SYSTEM_USER
    }]);
    if (!rows || !rows.length) return null;
    return rows[0].value as T;
}

function setCatalog<T>(nk: nkruntime.Nakama, key: CatalogKey, items: T): void {
    nk.storageWrite([{
        collection: "catalog",
        key: key,
        userId: SYSTEM_USER,
        value: items,
        permissionRead: 0,
        permissionWrite: 0
    }]);
}

function asRows(value: unknown): BuildingRow[] {
    return Array.isArray(value) ? value as BuildingRow[] : [];
}

function errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

function parseEnumCount(str: unknown): { name: string, count: number } | null {
    var m = String(str || "").trim().match(/^([a-zA-Z_][a-zA-Z0-9_]*)\((\d+)\)$/);
    if (!m) return null;
    return { name: m[1], count: parseInt(m[2], 10) };
}

function getTimeInSeconds(timeInStr: unknown): number {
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
