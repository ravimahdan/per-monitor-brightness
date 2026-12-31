const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

test("completed timers are released and repeating timers can be cancelled", () => {
    const pending = new Map();
    let next = 0;
    function schedule(priority, delay, callback) {
        pending.set(++next, callback);
        return next;
    }
    const GLib = {
        timeout_add: schedule,
        timeout_add_seconds: schedule,
        MainContext: { default: () => ({ find_source_by_id: id => pending.get(id) }) },
        source_remove: id => pending.delete(id)
    };
    const context = { imports: { gi: { GLib }, ui: { extension: {} } }, module: {} };
    vm.runInNewContext(fs.readFileSync(require.resolve("../lib/mainloopTools"), "utf8"), context);
    const timers = context.module.exports;
    const once = timers.setTimeout(() => true, 10);
    const repeat = timers.timeout_add_seconds(1, () => true);
    assert.equal(pending.get(once)(), false);
    assert.equal(pending.get(repeat)(), true);
    assert.deepEqual([...timers._sourceIds], [repeat]);
    timers.remove_all_sources();
    assert.equal(pending.has(repeat), false);
    assert.equal(timers._sourceIds.length, 0);
});
