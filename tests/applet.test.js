const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

// Exercise the real applet methods without starting Cinnamon or touching a display.
function fixture() {
    const timers = new Map();
    let next = 0;
    const context = {
        imports: {
            ui: { applet: { IconApplet: class {} }, extension: {} },
            gi: {
                Cinnamon: { WindowTracker: { get_default: () => null } },
                GLib: { get_user_data_dir: () => "/tmp" }
            },
            misc: {},
            gettext: { bindtextdomain() {}, dgettext: (_, text) => text }
        },
        require: () => ({
            timeout_add_seconds(seconds, tick) {
                timers.set(++next, { seconds, tick });
                return next;
            },
            clearTimeout: id => timers.delete(id)
        })
    };
    vm.runInNewContext(fs.readFileSync(require.resolve("../applet"), "utf8"), context);
    const applet = Object.create(context.BrightnessAndGamma.prototype);
    Object.assign(applet, {
        _periodicTimers: [], menu_sliders: {}, save_every: 45, apply_every: 0, is_running: true,
        _removed: false, _applet_icon: {}, baga_icon: "sun", way_to_set_off: "nochange",
        set_applet_icon_name(name) { this.icon = name; },
        set_applet_icon_symbolic_name(name) { this.icon = name; }
    });
    return { applet, timers };
}

test("pausing skips saves and changing intervals replaces existing sources", () => {
    const { applet, timers } = fixture();
    let saves = 0;
    applet.save_last_values = () => saves++;
    applet._scheduleTimers();
    assert.equal(timers.size, 4);
    const save = [...timers.values()].find(timer => timer.seconds === 45);
    applet.is_running = false;
    assert.equal(save.tick(), true);
    assert.equal(saves, 0);
    applet.is_running = true;
    save.tick();
    assert.equal(saves, 1);
    applet.apply_every = 10;
    applet._scheduleTimers();
    applet._scheduleTimers();
    assert.equal(timers.size, 5);
    applet._removed = true;
    applet._scheduleTimers();
    assert.equal(timers.size, 0);
});

test("the themed icon dims while paused and switching back restores the custom icon", () => {
    const { applet } = fixture();
    applet.follow_system_theme = true;
    applet.is_running = false;
    applet.set_gui_icon();
    assert.equal(applet.icon, "display-brightness-symbolic");
    assert.ok(applet._applet_icon.opacity < 255);
    applet.follow_system_theme = false;
    applet.set_gui_icon();
    assert.equal(applet.icon, "sun-off");
    assert.equal(applet._applet_icon.opacity, 255);
});

test("gamma mode does not imply xsct is installed or force a startup adjustment", () => {
    const { applet } = fixture();
    applet.gamma_or_temp = "gamma";
    applet.xsct_name = "xsct";
    applet.Paths = { xsct: null };
    assert.equal(applet._xsct_available(), false);
    applet.apply_startup = false;
    applet.update_xrandr = () => assert.fail("unexpected display change");
    applet._update_at_startup();
});

test("custom names follow connectors and blank names restore the detected label", () => {
    const { applet } = fixture();
    const left = { output_name: "DP-1", model: "Studio" };
    const right = { output_name: "DP-2", model: "Studio" };
    applet.get_connected_outputs = () => [right, left];
    applet.monitor_names = { "DP-1": "  Art & Design  ", "DP-2": " " };
    assert.equal(applet.get_output_label(left), "Art & Design");
    assert.equal(applet.get_output_label(right), "Studio (DP-2)");
    applet.monitor_names = {};
    assert.equal(applet.get_output_label(left), "Studio (DP-1)");
    assert.equal(applet.get_output_label({ output_name: "eDP-1" }), "Built-in display");
});

test("only active displays appear in settings and unplugging retains saved names", () => {
    const { applet } = fixture();
    let detected = [];
    let writes = 0;
    applet.settings = {
        getValue: () => detected,
        setValue(key, rows) {
            assert.equal(key, "detected_monitors");
            detected = rows;
            writes++;
        }
    };
    applet.monitor_names = { "DP-1": "Desk" };
    const output = { output_name: "DP-1", model: "Panel", is_connected: true, x: 0 };
    applet.screen_outputs = { "Screen 0": [output] };
    applet.set_connected_screen();
    applet.set_connected_screen();
    assert.equal(writes, 1);
    assert.equal(detected[0].label, "Panel");
    output.is_connected = false;
    applet.set_connected_screen();
    assert.equal(detected.length, 0);
    output.is_connected = true;
    applet.set_connected_screen();
    assert.equal(applet.get_output_label(output), "Desk");
});

test("menu order survives reconnects and leaves physical output order intact", () => {
    const { applet } = fixture();
    const outputs = ["DP-1", "HDMI-1", "DP-2"].map(output_name => ({ output_name }));
    applet.get_connected_outputs = () => outputs;
    const names = () => applet.getMenuOutputs().map(output => output.output_name);
    applet.monitor_order = ["DP-2", "DP-1"];
    assert.deepEqual(names(), ["DP-2", "DP-1", "HDMI-1"]);
    const right = outputs.pop();
    assert.deepEqual(names(), ["DP-1", "HDMI-1"]);
    outputs.push(right);
    assert.deepEqual(names(), ["DP-2", "DP-1", "HDMI-1"]);
    applet.monitor_order = [];
    assert.deepEqual(names(), ["DP-1", "HDMI-1", "DP-2"]);
});
