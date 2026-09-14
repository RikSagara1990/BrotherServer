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

export var BUILDINGS: { [uid: string]: BuildingInfo } = {};

export function loadCatalog(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama): void {
    try {
        var tables = fetchAllTables(nk, logger, ctx);
        for (var sheetName of Object.keys(tables)) {
            if (sheetName == "Buildings")
                parceBuildings(logger, nk, tables[sheetName]);
        }
    } catch (err) {
        logger.error("Failed to fetch/parse buildings from Google: %s", errorMessage(err));
        var cached = readBuildings(nk);
        if (!cached || Object.keys(cached).length === 0) {
            throw new Error("No buildings catalog in storage and Google fetch failed");
        }
        BUILDINGS = cached;
        logger.warn("Using existing buildings catalog: %s items", Object.keys(BUILDINGS).length);
    }
}

function parceBuildings(logger: nkruntime.Logger, nk: nkruntime.Nakama, sheet: unknown): void {
    logger.info("Buildings catalog is updating");

    var rows = asRows(sheet);
    // var incoming = buildBuildingsIndex(asRows(sheet));
    var current = readBuildings(nk) || {};
    var next: { [uid: string]: BuildingInfo } = {};

    var addedCount = 0;
    var updatedCount = 0;
    var skippedCount = 0;

    for (var i = 0; i < rows.length; i++) {
        var parsed = tryParseBuilding(logger, rows[i], i);
        if (!parsed) {
            skippedCount++;
            continue;
        }
        if (next[parsed.uid]) {
            logger.error("Duplicate building Uid '%s' (row %s), skipped", parsed.uid, i);
            skippedCount++;
            continue;
        }
        next[parsed.uid] = parsed.info;

        if (!current[parsed.uid]) addedCount++;
        else if (!isSameBuilding(current[parsed.uid], parsed.info)) updatedCount++;
    }

    if (Object.keys(next).length === 0) {
        logger.error("No valid buildings in sheet, storage not overwritten");
        BUILDINGS = current;
        return;
    }
    var removedCount = 0;
    for (var uid of Object.keys(current)) {
        if (!next[uid]) removedCount++;
    }


    persistBuildings(nk, next);
    BUILDINGS = next;
    logger.info("Buildings added=%d updated=%d removed=%d skipped=%d total=%d",
        addedCount, updatedCount, removedCount, skippedCount, Object.keys(next).length);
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

function isSameBuilding(a: BuildingInfo, b: BuildingInfo): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

function readBuildings(nk: nkruntime.Nakama): { [uid: string]: BuildingInfo } | null {
    var rows = nk.storageRead([{
        collection: "catalog",
        key: "buildings",
        userId: SYSTEM_USER
    }]);
    if (!rows || !rows.length) return null;
    var value = rows[0].value as { [uid: string]: BuildingInfo };
    return value;
}

function persistBuildings(nk: nkruntime.Nakama, buildings: { [uid: string]: BuildingInfo }): void {
    nk.storageWrite([{
        collection: "catalog",
        key: "buildings",
        userId: SYSTEM_USER,
        value: buildings,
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
