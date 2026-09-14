const MSG_TBLS_DATA = "TBLS_DATA";
const TYPE_STRT = "TYPE_";
const TYPE_END = "_ENDTYPE\n";

export type CatalogTables = { [sheetName: string]: unknown };

function unpackAllTables(response: string): CatalogTables {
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
    var tables: CatalogTables = {};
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

export function fetchAllTables(nk: nkruntime.Nakama, _logger: nkruntime.Logger, ctx: nkruntime.Context): CatalogTables {
    var url = ctx.env["GSFU_URL"];
    var ssid = ctx.env["GSFU_SSID"];
    var pass = ctx.env["GSFU_PASS"];
    if (!url || !ssid || !pass) {
        throw new Error("GSFU env missing: GSFU_URL / GSFU_SSID / GSFU_PASS");
    }
    var body =
        "action=" + encodeURIComponent("getAllTables") +
        "&ssid=" + encodeURIComponent(ssid) +
        "&pass=" + encodeURIComponent(pass);
    var res = nk.httpRequest(url, "post", {
        "Content-Type": "application/x-www-form-urlencoded"
    }, body, 120000);
    if (res.code < 200 || res.code >= 300) {
        throw new Error("GSFU HTTP " + res.code);
    }
    return unpackAllTables(res.body);
}
