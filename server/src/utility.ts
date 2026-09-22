import { GameConstant, getConstant } from "./data_parce";

export type JsonObject = { [key: string]: any };

export function getHeroRareMultiply(rare: string, level: number): number {
    if (rare === "rare") {
        return getConstant(GameConstant.HeroRareMultiply, 0.05) * level;
    }
    if (rare === "epic") {
        return getConstant(GameConstant.HeroEpicMultiply, 0.03) * level;
    }
    return getConstant(GameConstant.HeroCommonMultiply, 0.0175) * level;
}

export function asStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return [];
    }
    var result: string[] = [];
    for (var i = 0; i < value.length; i++) {
        result.push(String(value[i] || ""));
    }
    return result;
}

export function asObject(value: unknown): JsonObject | null {
    return isPlainObject(value) ? value : null;
}

export function isPlainObject(value: unknown): value is JsonObject {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
