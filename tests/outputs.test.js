const test = require("node:test");
const assert = require("node:assert/strict");
const { parseScreenOutputs } = require("../lib/outputs");

test("active outputs retain signed offsets and inactive connectors retain their indices", () => {
    const screens = parseScreenOutputs([
        "Screen 0: current 3840 x 1080",
        "DP-1 disconnected",
        "HDMI-1 connected (normal)",
        "DP-2 connected primary 1920x1080-1920+0",
        "Screen 1: current 1280 x 720",
        "DP-3 connected 1280x720+30-5"
    ].join("\n"));
    assert.deepEqual(screens["Screen 0"].map(o => o.is_connected), [false, false, true]);
    assert.equal(screens["Screen 0"][2].x, -1920);
    assert.equal(screens["Screen 1"][0].x, 30);
});

test("EDID model belongs to the preceding output only", () => {
    const name = Buffer.from("Desk Panel\n  ").toString("hex");
    const hex = ("00".repeat(54) + "000000FC00" + name).padEnd(256, "0");
    const rows = hex.match(/.{32}/g).map(row => "\t\t" + row).join("\n");
    const text = "Screen 0:\nDP-1 connected 800x600+0+0\n\tEDID:\n" + rows + "\nDP-2 disconnected";
    assert.deepEqual(parseScreenOutputs(text)["Screen 0"].map(o => o.model), ["Desk Panel", ""]);
});
