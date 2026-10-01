import { loadCatalog } from "./data_parce";
import { createDefaultData, hasGameData, rpcExtractResource, rpcSaveGameData } from "./save";
import { afterReadGameData } from "./tasks";

function InitModule(
    ctx: nkruntime.Context,
    logger: nkruntime.Logger,
    nk: nkruntime.Nakama,
    initializer: nkruntime.Initializer
) {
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

function afterAuthenticateCreateDefaultData(
    ctx: nkruntime.Context,
    logger: nkruntime.Logger,
    nk: nkruntime.Nakama,
    _data: nkruntime.Session,
    _request: unknown
) {
    var userId = ctx.userId;
    if (!userId) {
        logger.error("createDefaultData skipped: no userId");
        return;
    }
    if (hasGameData(nk, userId)) {
        logger.info("game_data already exists for %s, skip", userId);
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

// Reference InitModule to avoid it getting removed on build
// https://heroiclabs.com/docs/nakama/server-framework/typescript-runtime/
!InitModule && InitModule.bind(null);